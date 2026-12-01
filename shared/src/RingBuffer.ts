/**
 * Fixed-capacity circular ring buffer for streaming ticks in O(1) push time.
 */
export class RingBuffer<T> {
  private readonly buffer: (T | undefined)[];
  private head = 0;
  private count = 0;
  private readonly capacity: number;

  constructor(capacity = 300) {
    if (capacity <= 0) {
      throw new Error("RingBuffer capacity must be positive");
    }
    this.capacity = capacity;
    this.buffer = new Array<T | undefined>(capacity);
  }

  push(item: T): void {
    this.buffer[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count++;
    }
  }

  pushMany(items: readonly T[]): void {
    for (const item of items) {
      this.push(item);
    }
  }

  get size(): number {
    return this.count;
  }

  get maxCapacity(): number {
    return this.capacity;
  }

  /**
   * Returns elements in chronological order (oldest first, newest last).
   */
  toArray(): T[] {
    if (this.count === 0) return [];
    const result = new Array<T>(this.count);
    const start =
      this.count < this.capacity ? 0 : this.head;
    for (let i = 0; i < this.count; i++) {
      const idx = (start + i) % this.capacity;
      result[i] = this.buffer[idx] as T;
    }
    return result;
  }

  /**
   * Returns the last N elements in chronological order (oldest -> newest).
   */
  lastN(n: number): T[] {
    const take = Math.min(Math.max(0, n), this.count);
    if (take === 0) return [];
    const result = new Array<T>(take);
    for (let i = 0; i < take; i++) {
      const idx =
        (this.head - take + i + this.capacity * 2) % this.capacity;
      result[i] = this.buffer[idx] as T;
    }
    return result;
  }

  latest(): T | undefined {
    if (this.count === 0) return undefined;
    const idx = (this.head - 1 + this.capacity) % this.capacity;
    return this.buffer[idx];
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.buffer.fill(undefined);
  }
}
