import unittest

from player_tracker.follow import Person
from player_tracker.moments import MAX_CLIP, MIN_CLIP, group_moments, near_ball_times


def at(t, x=0.5):
    return Person(t=t, track=1, x1=x - 0.01, y1=0.4, x2=x + 0.01, y2=0.5)


class NearBall(unittest.TestCase):
    def test_ball_at_the_feet_counts(self):
        path = [at(1.0), at(2.0)]
        balls = {1.0: [(0.5, 0.5)], 2.0: [(0.9, 0.5)]}
        self.assertEqual(near_ball_times(path, balls), [1.0])

    def test_reach_scales_with_how_big_the_player_looks(self):
        far = Person(t=1.0, track=1, x1=0.49, y1=0.48, x2=0.51, y2=0.5)  # small: far away
        self.assertEqual(near_ball_times([far], {1.0: [(0.55, 0.5)]}), [])


class Group(unittest.TestCase):
    def test_joins_short_gaps_and_pads(self):
        times = [10.0, 10.2, 10.4, 11.5, 11.7]
        [m] = group_moments(times, step=0.2)
        self.assertEqual(m["start_time"], 7.0)
        self.assertAlmostEqual(m["end_time"], 13.9)
        self.assertEqual(m["title"], "Near the ball")

    def test_separate_moments_far_apart(self):
        ms = group_moments([10.0, 10.2, 100.0], step=0.2)
        self.assertEqual(len(ms), 2)

    def test_lengths_stay_between_limits(self):
        long_run = [round(i * 0.2, 2) for i in range(0, 400)]  # 80 s on the ball
        ms = group_moments(long_run + [500.0], step=0.2)
        for m in ms:
            self.assertGreaterEqual(m["end_time"] - m["start_time"], MIN_CLIP - 0.01)
            self.assertLessEqual(m["end_time"] - m["start_time"], MAX_CLIP + 0.01)

    def test_stays_inside_the_video(self):
        [m] = group_moments([1.0], step=0.2, duration=3.0)
        self.assertGreaterEqual(m["start_time"], 0)
        self.assertLessEqual(m["end_time"], 3.0)

    def test_keeps_the_longest_when_there_are_too_many(self):
        times = []
        for k in range(30):
            base = k * 60.0
            times += [base + i * 0.2 for i in range(1 + k % 5)]
        ms = group_moments(times, step=0.2, max_moments=25)
        self.assertEqual(len(ms), 25)
        self.assertEqual(ms, sorted(ms, key=lambda m: m["start_time"]))

    def test_nothing_in_nothing_out(self):
        self.assertEqual(group_moments([], step=0.2), [])


if __name__ == "__main__":
    unittest.main()
