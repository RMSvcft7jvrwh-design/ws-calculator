"""Independent rational cross-check: python3 tests/refresh-reference.py.

Uses tuples for clock and pending reveals, and memoizes conditional kill odds,
rather than the production engine's forward probability maps.
"""
from fractions import Fraction as F
from functools import lru_cache
import unittest


def kill(level, clock, deck, deck_cx, waiting, waiting_cx, clock_cx, hits):
    hits = tuple(h for h in hits if h)

    @lru_cache(None)
    def solve(deck, deck_cx, waiting, waiting_cx, level, clock, ix, pending):
        if level == 4:
            return F(1)
        if len(clock) >= 7:
            bottom = list(clock[:7])
            bottom.remove(min(bottom))
            return solve(deck, deck_cx, waiting + 6, waiting_cx + sum(bottom),
                         level + 1, clock[7:], ix, pending)
        if deck == 0:
            if waiting:
                return sum(F(q, waiting) * solve(
                    waiting - 1, waiting_cx - card, 0, 0, level,
                    clock + (card,), ix, pending
                ) for card, q in enumerate((waiting - waiting_cx, waiting_cx)) if q)
            if not pending or pending[-1] != 1:
                return F(1)
        if ix == len(hits):
            return F(0)
        if pending and pending[-1] == 1:
            return solve(deck, deck_cx, waiting + len(pending), waiting_cx + 1,
                         level, clock, ix + 1, ())
        if len(pending) == hits[ix]:
            return solve(deck, deck_cx, waiting, waiting_cx,
                         level, clock + pending, ix + 1, ())
        return sum(F(q, deck) * solve(deck - 1, deck_cx - card, waiting, waiting_cx,
                                     level, clock, ix, pending + (card,))
                   for card, q in enumerate((deck - deck_cx, deck_cx)) if q)

    return solve(deck, deck_cx, waiting, waiting_cx, level,
                 (1,) * clock_cx + (0,) * (clock - clock_cx), 0, ())


class Reference(unittest.TestCase):
    def test_six_matching_fixtures(self):
        rows = [
            (3, 0, 24, 7, 12, 1, 0, '222131313', 77.267527),
            (3, 6, 1, 1, 8, 0, 0, '1', 100),
            (3, 5, 1, 0, 8, 4, 0, '2', 50),
            (3, 4, 1, 0, 8, 4, 0, '2', 50),
            (2, 6, 3, 1, 12, 5, 1, '33333', 0.091575),
            (2, 5, 8, 2, 24, 5, 0, '222131313', 84.467524),
        ]
        for *board, hits, expected in rows:
            with self.subTest(board=board, hits=hits):
                self.assertAlmostEqual(float(kill(*board, tuple(map(int, hits))) * 100),
                                       expected, places=6)

    def test_disputed_fixture(self):
        for clock, expected in [(6, 92.008370), (5, 78.913778)]:
            actual = kill(2, clock, 8, 2, 24, 5, 1, tuple(map(int, '222131313')))
            self.assertAlmostEqual(float(actual * 100), expected, places=6)
            print(f'2-{clock}, clock CX=1: {actual} = {float(actual * 100):.9f}%')


if __name__ == '__main__':
    unittest.main()
