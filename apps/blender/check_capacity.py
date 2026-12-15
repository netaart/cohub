from worker import broker, queue


consumer = broker.consume(queue, prefetch=8, timeout=100)
first = next(consumer)
assert first is not None
try:
    assert next(consumer) is None
finally:
    consumer.requeue([first])
