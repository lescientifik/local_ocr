"""Turn a PP-OCR ONNX model into the compact program run by the custom WebAssembly engine.

usage: uv run --no-project --with onnx tools/convert.py <inference.onnx> <out.bin> [--float] [--classes=1,2,3] [--prune=file.npz]

The graph is simplified (identities, batch norms, biases, GELU and Swish patterns), then matched to a few fused operations
on channel-last tensors. Weights of pointwise and spatial convolutions are stored as int8 with one scale per output channel.
Layout: "LEN1", counts, 20 words per operation, then the weights, 16-byte aligned.
"""

import struct
import sys
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import onnx
from onnx import helper, numpy_helper

CONV, DW, SE, MLP, ADD, UPADD, CONCAT, MAXPOOL, AVGPOOL, DECONV, ENCODER, HEAD = range(12)
ACT = {"": 0, "relu": 1, "gelu": 2, "hswish": 3, "swish": 4, "sigmoid": 5}
WORDS = 20


@dataclass
class Node:
    """One operation of the simplified graph."""

    op: str
    ins: list[str]
    out: str
    w: np.ndarray | None = None
    b: np.ndarray | None = None
    act: str = ""
    attr: dict[str, object] = field(default_factory=dict)


class Graph:
    """Simplified view of an ONNX graph."""

    def __init__(self, path: Path) -> None:
        """Load the model and fold identities and constants away."""
        g = onnx.load(str(path)).graph
        self.const = {t.name: numpy_helper.to_array(t) for t in g.initializer}
        self.alias: dict[str, str] = {}
        self.nodes: list[Node] = []
        for n in g.node:
            ins = [self.name(i) for i in n.input if i]
            if n.op_type == "Identity":
                if ins[0] in self.const:
                    self.const[n.output[0]] = self.const[ins[0]]
                self.alias[n.output[0]] = ins[0]
                continue
            self.nodes.append(Node(n.op_type, ins, n.output[0], attr={a.name: helper.get_attribute_value(a) for a in n.attribute}))
        self.output = self.name(g.output[0].name)
        self.weights()
        self.activations()

    def name(self, x: str) -> str:
        """Follow identities."""
        while x in self.alias:
            x = self.alias[x]
        return x

    def users(self, x: str) -> list[Node]:
        """Nodes that read a tensor."""
        return [n for n in self.nodes if x in n.ins]

    def only(self, x: str, op: str) -> Node | None:
        """Return the single reader of a tensor when it has the given type."""
        u = self.users(x)
        return u[0] if len(u) == 1 and u[0].op == op else None

    def scalar(self, n: Node) -> float:
        """Value of the one-element constant input of a binary node."""
        return next(float(np.ravel(self.const[i])[0]) for i in n.ins if i in self.const and self.const[i].size == 1)

    def absorb(self, n: Node, gone: list[Node], act: str = "") -> None:
        """Merge following nodes into n."""
        n.out = gone[-1].out
        if act:
            n.act = act
        self.nodes = [m for m in self.nodes if not any(m is g for g in gone)]

    def weights(self) -> None:
        """Attach weights to convolutions, then fold batch norms and biases."""
        for n in self.nodes:
            if n.op in ("Conv", "ConvTranspose") and n.ins[1] in self.const:
                n.w = self.const[n.ins[1]].astype(np.float32)
                cout = n.w.shape[0] if n.op == "Conv" else n.w.shape[1]
                n.b = self.const[n.ins[2]].astype(np.float32) if len(n.ins) > 2 else np.zeros(cout, np.float32)
                n.ins = n.ins[:1]
        for n in list(self.nodes):
            if n.w is None or n.b is None:
                continue
            squeeze = self.only(n.out, "Squeeze")  # 1-D convolutions of the tiny recogniser
            if squeeze is not None:
                self.absorb(n, [squeeze])
            bn = self.only(n.out, "BatchNormalization")
            if bn is not None:
                scale, shift, mean, var = (self.const[i].astype(np.float64) for i in bn.ins[1:5])
                k = scale / np.sqrt(var + float(bn.attr["epsilon"]))  # ty: ignore[invalid-argument-type]
                n.w = (n.w * k[:, None, None, None]).astype(np.float32)
                n.b = ((n.b - mean) * k + shift).astype(np.float32)
                self.absorb(n, [bn])
            add = self.only(n.out, "Add")
            if add is not None:
                c = next((self.const[i] for i in add.ins if i in self.const), None)
                if c is not None and c.size == n.b.size:
                    n.b = n.b + c.reshape(-1).astype(np.float32)
                    self.absorb(n, [add])

    def activations(self) -> None:
        """Fold activation patterns into the convolution before them."""
        for n in list(self.nodes):
            if n.w is None:
                continue
            u = self.users(n.out)
            ops = sorted(m.op for m in u)
            if ops == ["Relu"] or ops == ["Sigmoid"]:
                self.absorb(n, u, {"Relu": "relu", "Sigmoid": "sigmoid"}[ops[0]])
            elif ops == ["Div", "Mul"]:
                div = next(m for m in u if m.op == "Div")
                chain = [div]
                for op in ("Erf", "Add", "Mul", "Mul"):
                    nxt = self.only(chain[-1].out, op)
                    if nxt is None:
                        raise SystemExit(f"GELU pattern broken after {n.out}")
                    chain.append(nxt)
                self.absorb(n, chain, "gelu")
            elif ops in (["HardSigmoid", "Mul"], ["Mul", "Sigmoid"]):
                gate = next(m for m in u if m.op != "Mul")
                self.absorb(n, [gate, next(m for m in u if m.op == "Mul")], "hswish" if gate.op == "HardSigmoid" else "swish")


class Writer:
    """Accumulates operations and weights."""

    def __init__(self, as_float: bool) -> None:
        """Start an empty program."""
        self.ops: list[list[int]] = []
        self.blob = bytearray()
        self.ids: dict[str, int] = {}
        self.as_float = as_float

    def tensor(self, name: str) -> int:
        """Return the number of a tensor."""
        return self.ids.setdefault(name, len(self.ids))

    def put(self, *arrays: np.ndarray) -> int:
        """Append arrays (each 16-byte aligned) and return the offset of the first."""
        at = len(self.blob)
        for a in arrays:
            self.blob += a.tobytes()
            self.blob += bytes(-len(self.blob) % 16)
        return at

    def dense(self, w: np.ndarray, b: np.ndarray) -> int:
        """Store a matrix of shape (outputs, inputs) with its bias."""
        if self.as_float:
            return self.put(w.astype(np.float32), b.astype(np.float32))
        scale = np.maximum(np.abs(w).max(axis=1), 1e-12) / 127
        q = np.clip(np.rint(w / scale[:, None]), -127, 127).astype(np.int8)
        return self.put(q, scale.astype(np.float32), b.astype(np.float32))

    def add(self, kind: int, *words: int) -> None:
        """Append one operation."""
        self.ops.append([kind, *words, *([0] * (WORDS - 1 - len(words)))])

    def save(self, path: Path, source: str, result: str) -> None:
        """Write the program."""
        head = struct.pack("<4s5I", b"LEN1", len(self.ops), len(self.ids), self.ids[source], self.ids[result], int(self.as_float))
        body = b"".join(struct.pack(f"<{WORDS}I", *(w & 0xFFFFFFFF for w in o)) for o in self.ops)
        data = head + body
        path.write_bytes(data + bytes(-len(data) % 16) + bytes(self.blob))


def bits(x: float) -> int:
    """Return the bit pattern of a float32."""
    return struct.unpack("<I", struct.pack("<f", x))[0]


def pads(n: Node) -> tuple[int, int, int, int]:
    """Padding as top, left, bottom, right."""
    if n.attr.get("auto_pad") == b"SAME_UPPER":
        return (0, 0, 1, 1)  # only met with 2x2 kernels, stride 1
    p = n.attr.get("pads", [0, 0, 0, 0])
    return tuple(p)  # ty: ignore[invalid-return-type]


def encoder(g: Graph, w: Writer, start: str) -> str:
    """Emit the two transformer layers and the last normalisation of the small recogniser; return its output name."""
    c, at = g.const, w.put()

    def linear(i: int) -> None:
        w.dense(c[f"linear_{i}.w_0"].T.astype(np.float32), c[f"linear_{i}.b_0"])

    names = {k.rsplit(".", 1)[-1]: v.astype(np.float32).reshape(-1) for k, v in c.items() if "helper.reshape." in k}
    for layer in range(2):
        w.put(names[str(4 * layer)], names[str(4 * layer + 1)])
        linear(4 * layer)
        linear(4 * layer + 1)
        w.put(names[str(4 * layer + 2)], names[str(4 * layer + 3)])
        linear(4 * layer + 2)
        linear(4 * layer + 3)
    w.put(names["8"], names["9"])
    last = next(n for n in g.nodes if n.op == "Transpose" and n.attr["perm"] == [0, 3, 1, 2])
    w.add(ENCODER, w.tensor(start), w.tensor(last.out), at)
    return last.out


def slim(n: Node, nxt: Node, pruned: dict[str, np.ndarray]) -> None:
    """Apply tools/prune.py to one expand / reduce pair: fewer middle channels, refitted reduce layer."""
    if f"{n.out}|keep" in pruned and n.w is not None and n.b is not None:
        keep = pruned[f"{n.out}|keep"]
        n.w, n.b = n.w[keep], n.b[keep]
        nxt.w, nxt.b = pruned[f"{n.out}|w"][:, :, None, None], pruned[f"{n.out}|b"]


def convert(g: Graph, w: Writer, classes: list[int] | None, pruned: dict[str, np.ndarray]) -> str:
    """Walk the graph in order, emitting fused operations; return the result tensor."""
    done: set[str] = set()
    head_src = ""
    for n in g.nodes:
        if n.out in done:
            continue
        t = w.tensor
        if n.op == "Conv" and n.w is not None and n.b is not None:
            kh, kw = n.w.shape[2:]
            strides = n.attr.get("strides", [1, 1])
            geometry = (kh, kw, *strides, *pads(n))  # ty: ignore[not-iterable]
            if int(n.attr.get("group", 1)) > 1:  # ty: ignore[invalid-argument-type]
                w.add(DW, t(n.ins[0]), t(n.out), *geometry, n.w.shape[0], ACT[n.act], w.put(n.w[:, 0].transpose(1, 2, 0).reshape(kh * kw, -1), n.b))
                continue
            if n.ins == ["x"] and classes is not None:
                n.w = n.w.sum(axis=1, keepdims=True)  # recognisers receive three equal channels: one is enough
            nxt = g.only(n.out, "Conv")
            if kh == kw == 1 and n.act == "gelu" and nxt is not None and nxt.w is not None and nxt.b is not None and nxt.w.shape[2:] == (1, 1) and nxt.act == "":
                slim(n, nxt, pruned)
                # Expand, GELU, reduce, with the residual when there is one: evaluated pixel by pixel.
                out, res = nxt.out, g.only(nxt.out, "Add")
                residual = res is not None and n.ins[0] in res.ins
                if residual and res is not None:
                    out = res.out
                    done.add(res.out)
                done.add(nxt.out)
                w.add(MLP, t(n.ins[0]), t(out), n.w.shape[1], n.w.shape[0], nxt.w.shape[0], int(residual), w.dense(n.w[:, :, 0, 0], n.b), w.dense(nxt.w[:, :, 0, 0], nxt.b))
                continue
            flat = n.w.transpose(0, 2, 3, 1).reshape(n.w.shape[0], -1)
            w.add(CONV, t(n.ins[0]), t(n.out), *geometry, n.w.shape[1], n.w.shape[0], ACT[n.act], w.dense(flat, n.b))
        elif n.op in ("ReduceMean", "GlobalAveragePool") and g.only(n.out, "Conv") is not None:
            a = g.only(n.out, "Conv")
            b = g.only(a.out, "Conv") if a else None
            gate = g.only(b.out, "HardSigmoid") if b else None
            mul = g.only(gate.out, "Mul") if gate else None
            if a is None or b is None or gate is None or mul is None or a.w is None or a.b is None or b.w is None or b.b is None:
                raise SystemExit(f"squeeze-excitation broken at {n.out}")
            out, add = mul.out, g.only(mul.out, "Add")
            plus = add is not None and n.ins[0] in add.ins
            if plus and add is not None:
                out = add.out
                done.add(add.out)
            done.update({a.out, b.out, gate.out, mul.out})
            w.add(SE, t(n.ins[0]), t(out), a.w.shape[1], a.w.shape[0], bits(float(gate.attr["alpha"])), int(plus), w.put(a.w[:, :, 0, 0], a.b, b.w[:, :, 0, 0], b.b))  # ty: ignore[invalid-argument-type]
        elif n.op == "Resize":
            add = g.only(n.out, "Add")
            scale = int(g.const[n.ins[-1]][-1])
            if add is not None:
                other = next(i for i in add.ins if i != n.out)
                done.add(add.out)
                w.add(UPADD, t(other), t(n.ins[0]), t(add.out), scale)
            else:
                g.alias[n.out] = f"{scale}x{n.ins[0]}"
        elif n.op == "Concat" and "auto.cast.9" not in n.out and len(n.ins) in (2, 4) and not any(i in g.const for i in n.ins):
            words = []
            for i in n.ins:
                name = g.alias.get(i, i)
                factor, _, src = name.partition("x") if i in g.alias else ("1", "", name)
                words += [t(src), int(factor)]
            w.add(CONCAT, t(n.out), len(n.ins), *words)
        elif n.op == "Add" and not any(i in g.const for i in n.ins) and not head_src:
            w.add(ADD, t(n.ins[0]), t(n.ins[1]), t(n.out))
        elif n.op == "MaxPool":
            w.add(MAXPOOL, t(n.ins[0]), t(n.out))
        elif n.op == "AveragePool":
            w.add(AVGPOOL, t(n.ins[0]), t(n.out))
        elif n.op == "ConvTranspose" and n.w is not None and n.b is not None:
            # 2x2 kernel, stride 2: each input pixel gives four output pixels, like a pointwise layer with four times the outputs.
            flat = n.w.transpose(2, 3, 1, 0).reshape(-1, n.w.shape[0])
            w.add(DECONV, t(n.ins[0]), t(n.out), n.w.shape[0], n.w.shape[1], ACT[n.act], w.put(flat, np.tile(n.b, 4)))
        elif n.op == "Shape" and "linear_7.w_0" in g.const:
            out = encoder(g, w, n.ins[0])
            skip = next(m for m in g.nodes if m.op == "Add" and out in m.ins)
            w.add(ADD, t(out), t(next(i for i in skip.ins if i != out)), t(skip.out))
            head_src = skip.out
            break
        elif n.op in ("Squeeze", "Unsqueeze", "Transpose"):
            g.alias[n.out] = n.ins[0]
            for m in g.nodes:
                m.ins = [n.ins[0] if i == n.out else i for i in m.ins]
        elif n.op == "MatMul" and n.ins[1] == "linear_0.w_0" and "linear_1.w_0" in g.const:
            # Bottleneck of the tiny recogniser's head.
            add = g.only(n.out, "Add")
            if add is None:
                raise SystemExit("head bias missing")
            m = g.const["linear_0.w_0"].T
            w.add(CONV, t(n.ins[0]), t(add.out), 1, 1, 1, 1, 0, 0, 0, 0, m.shape[1], m.shape[0], 0, w.dense(m, g.const["linear_0.b_0"]))
            head_src = add.out
            break
        else:
            raise SystemExit(f"unexpected {n.op} {n.ins} -> {n.out}")
    if not head_src:
        return g.output
    last = max((k for k in g.const if k.startswith("linear_") and k.endswith(".w_0")), key=lambda k: int(k.split("_")[1].split(".")[0]))
    m, b = g.const[last].T.astype(np.float32), g.const[last.replace(".w_0", ".b_0")].astype(np.float32)
    if classes is None:
        raise SystemExit("a recogniser needs --classes")
    # Classes a French report can contain come first, so that the others are only evaluated for the confidence.
    keep = set(classes)
    order = [*classes, *(i for i in range(len(b)) if i not in keep)]
    pad = -len(order) % 8
    m, b = np.pad(m[order], ((0, pad), (0, 0))), np.pad(b[order], (0, pad), constant_values=-1e9)
    w.add(HEAD, w.tensor(head_src), w.tensor("classes"), m.shape[1], m.shape[0], len(classes), w.dense(m, b))
    return "classes"


def main() -> None:
    """Convert one model."""
    flags = [a for a in sys.argv[1:] if a.startswith("--")]
    src, dst = (Path(a) for a in sys.argv[1:] if not a.startswith("--"))
    classes = next(([int(c) for c in f.split("=")[1].split(",")] for f in flags if f.startswith("--classes=")), None)
    g, w = Graph(src), Writer("--float" in flags)
    w.tensor("x")
    pruned = next((dict(np.load(f.split("=")[1])) for f in flags if f.startswith("--prune=")), {})
    result = convert(g, w, classes, pruned)
    w.save(dst, "x", result)
    kinds = ["conv", "dw", "se", "mlp", "add", "upadd", "concat", "maxpool", "avgpool", "deconv", "encoder", "head"]
    print(dst.name, f"{dst.stat().st_size / 1e6:.2f} Mo", {k: c for i, k in enumerate(kinds) if (c := sum(o[0] == i for o in w.ops))})


if __name__ == "__main__":
    main()
