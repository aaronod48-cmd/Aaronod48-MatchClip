import unittest

from player_tracker.request import BadRequest, parse_request

GOOD = {
    "video_url": "https://stream.mux.com/abc123.m3u8?token=xyz",
    "tap_seconds": 120.5,
    "tap_x": 0.4,
    "tap_y": 0.6,
    "max_moments": 25,
}


class Request(unittest.TestCase):
    def test_good_request(self):
        r = parse_request(GOOD)
        self.assertEqual(r.tap_seconds, 120.5)
        self.assertNotIn("token", repr(r))  # the private link never reaches the logs

    def test_only_signed_mux_links(self):
        for url in [
            "http://stream.mux.com/abc.m3u8?token=x",
            "https://evil.example/abc.m3u8?token=x",
            "https://stream.mux.com.evil.example/a.m3u8?token=x",
            "https://stream.mux.com/abc.m3u8",
        ]:
            with self.assertRaises(BadRequest, msg=url):
                parse_request({**GOOD, "video_url": url})

    def test_tap_must_be_on_the_frame(self):
        with self.assertRaises(BadRequest):
            parse_request({**GOOD, "tap_x": 1.5})
        with self.assertRaises(BadRequest):
            parse_request({**GOOD, "tap_y": True})

    def test_moment_limit(self):
        with self.assertRaises(BadRequest):
            parse_request({**GOOD, "max_moments": 100})


if __name__ == "__main__":
    unittest.main()
