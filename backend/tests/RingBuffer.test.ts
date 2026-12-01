import { RingBuffer } from "@profithub/shared";

describe("RingBuffer", () => {
  test("maintains fixed capacity and chronological order", () => {
    const rb = new RingBuffer<number>(3);
    rb.pushMany([10, 20, 30, 40, 50]);
    expect(rb.size).toBe(3);
    expect(rb.toArray()).toEqual([30, 40, 50]);
    expect(rb.lastN(2)).toEqual([40, 50]);
    expect(rb.latest()).toBe(50);
  });

  test("handles fewer items than capacity", () => {
    const rb = new RingBuffer<number>(5);
    rb.pushMany([1, 2]);
    expect(rb.size).toBe(2);
    expect(rb.toArray()).toEqual([1, 2]);
    expect(rb.lastN(4)).toEqual([1, 2]);
  });
});
