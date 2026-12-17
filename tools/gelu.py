"""Fit the even part of GELU used by engine/src/maths.rs and write engine/src/gelu.in.

usage: uv run --no-project --with numpy --with scipy tools/gelu.py
"""

from pathlib import Path

import numpy as np
from numpy.polynomial import chebyshev, polynomial
from scipy.special import erf

LIMIT, DEGREE = 20.0, 11
nodes = np.cos(np.pi * (np.arange(4000) + 0.5) / 4000)


def even(u: np.ndarray) -> np.ndarray:
    """Return x/2 * erf(x/sqrt 2) where u = 2 x^2 / LIMIT - 1."""
    x = np.sqrt((u + 1) * LIMIT / 2)
    return x / 2 * erf(x / np.sqrt(2))


fit = chebyshev.cheb2poly(chebyshev.chebfit(nodes, even(nodes), DEGREE))[::-1].astype(np.float32)
Path("engine/src/gelu.in").write_text("[" + ", ".join(str(c) for c in fit) + "]\n", encoding="utf-8")
u = np.linspace(-1, 1, 200001, dtype=np.float32)
p = polynomial.polyval(u.astype(np.float64), fit[::-1].astype(np.float64))
print("max error", np.abs(p - even(u.astype(np.float64))).max(), "at the limit", even(np.array([1.0]))[0] - np.sqrt(LIMIT) / 2)
