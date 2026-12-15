from unittest import TestCase, main

import pynvml as nvml

from worker import broker, has_capacity, max_load, min_free_mib, queue


class CapacityTest(TestCase):
    def test_limits(self):
        required = min_free_mib * 1024**2
        self.assertTrue(has_capacity(required, max_load))
        self.assertFalse(has_capacity(required - 1, 0))
        self.assertFalse(has_capacity(required * 2, max_load + 1))

    def test_unavailable_gpu_cannot_claim(self):
        consumer = broker.consume(queue, prefetch=8)
        self.assertEqual(consumer.prefetch, 1)
        with self.assertRaises(nvml.NVMLError):
            next(consumer)


if __name__ == '__main__':
    main()
