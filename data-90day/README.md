# Deriv 90-day tick digits

Real Deriv history, 90 days per market, for paper research / rule testing only.

Each `<SYM>.json`: symbol, start_epoch (UTC seconds), step_seconds, pip_size,
ticks, gaps [[index, dt_seconds], ...], digits (string, last digit per tick in order).

Tick time for index i: start_epoch + i*step_seconds, plus sum of (dt-step) for gaps with index <= i.
