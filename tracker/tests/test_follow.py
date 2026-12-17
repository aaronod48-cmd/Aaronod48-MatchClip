import unittest

from player_tracker.follow import FollowSettings, Person, colour_match, follow_player, pick_tapped

RED = (1.0, 0.0)
BLUE = (0.0, 1.0)


def run(track, t0, t1, x0, x1, colour=RED, y=0.5, step=0.2):
    """A person moving in a straight line from x0 to x1 between t0 and t1."""
    out = []
    n = int(round((t1 - t0) / step))
    for i in range(n + 1):
        t = round(t0 + i * step, 2)
        x = x0 + (x1 - x0) * (i / n if n else 0)
        out.append(Person(t=t, track=track, x1=x - 0.01, y1=y - 0.04, x2=x + 0.01, y2=y + 0.04, colour=colour))
    return out


class PickTapped(unittest.TestCase):
    def test_box_under_the_tap_wins(self):
        a = Person(0, 1, 0.1, 0.4, 0.12, 0.5, RED)
        b = Person(0, 2, 0.5, 0.4, 0.52, 0.5, RED)
        self.assertEqual(pick_tapped([a, b], 0.51, 0.45).track, 2)

    def test_nearby_person_if_the_tap_just_misses(self):
        a = Person(0, 1, 0.5, 0.4, 0.52, 0.5, RED)
        self.assertEqual(pick_tapped([a], 0.53, 0.45).track, 1)

    def test_nobody_if_the_tap_is_far_from_everyone(self):
        a = Person(0, 1, 0.1, 0.4, 0.12, 0.5, RED)
        self.assertIsNone(pick_tapped([a], 0.9, 0.9))


class Follow(unittest.TestCase):
    def test_follows_one_unbroken_track(self):
        people = run(7, 0, 10, 0.2, 0.4) + run(8, 0, 10, 0.8, 0.6, BLUE)
        res = follow_player(people, 5.0, 0.3, 0.5)
        self.assertEqual(res.start_track, 7)
        self.assertEqual({p.track for p in res.path}, {7})
        self.assertAlmostEqual(res.path[0].t, 0)
        self.assertAlmostEqual(res.path[-1].t, 10)

    def test_joins_a_broken_track_close_by_in_the_same_colours(self):
        people = run(1, 0, 5, 0.2, 0.3) + run(2, 5.6, 12, 0.31, 0.4)
        res = follow_player(people, 2.0, 0.25, 0.5)
        self.assertEqual({p.track for p in res.path}, {1, 2})
        self.assertEqual(res.joins, 1)

    def test_joins_backwards_from_the_tap(self):
        people = run(1, 0, 5, 0.2, 0.3) + run(2, 5.6, 12, 0.31, 0.4)
        res = follow_player(people, 10.0, 0.38, 0.5)
        self.assertEqual(res.start_track, 2)
        self.assertEqual({p.track for p in res.path}, {1, 2})
        self.assertAlmostEqual(res.path[0].t, 0)

    def test_does_not_jump_to_the_other_team(self):
        people = run(1, 0, 5, 0.2, 0.3) + run(2, 5.6, 12, 0.31, 0.4, BLUE)
        res = follow_player(people, 2.0, 0.25, 0.5)
        self.assertEqual({p.track for p in res.path}, {1})

    def test_does_not_jump_across_the_pitch(self):
        people = run(1, 0, 5, 0.2, 0.3) + run(2, 5.6, 12, 0.9, 0.95)
        res = follow_player(people, 2.0, 0.25, 0.5)
        self.assertEqual({p.track for p in res.path}, {1})

    def test_prefers_the_closer_teammate(self):
        people = run(1, 0, 5, 0.2, 0.3) + run(2, 5.4, 9, 0.32, 0.4) + run(3, 5.4, 9, 0.36, 0.4)
        res = follow_player(people, 2.0, 0.25, 0.5)
        self.assertIn(2, {p.track for p in res.path})
        self.assertNotIn(3, {p.track for p in res.path})

    def test_gives_up_after_a_long_gap(self):
        people = run(1, 0, 5, 0.2, 0.3) + run(2, 30, 35, 0.3, 0.35)
        res = follow_player(people, 2.0, 0.25, 0.5, FollowSettings(max_gap=6))
        self.assertEqual({p.track for p in res.path}, {1})

    def test_nothing_when_the_tap_time_has_no_frame(self):
        people = run(1, 0, 5, 0.2, 0.3)
        self.assertEqual(follow_player(people, 60.0, 0.25, 0.5).path, [])

    def test_colour_match(self):
        self.assertAlmostEqual(colour_match(RED, RED), 1.0)
        self.assertAlmostEqual(colour_match(RED, BLUE), 0.0)
        self.assertAlmostEqual(colour_match((), RED), 0.0)


if __name__ == "__main__":
    unittest.main()
