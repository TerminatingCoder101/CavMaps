// A stable min-heap. Ties follow first insertion into the open set, even
// when a shorter path decreases an existing node's priority.
type Entry = { id: string; score: number; order: number };
function before(a: Entry, b: Entry) {
  return a.score < b.score || (a.score === b.score && a.order < b.order);
}

export class Frontier {
  private heap: Entry[] = [];
  private positions = new Map<string, number>();
  private sequence = 0;

  private put(index: number, entry: Entry) {
    this.heap[index] = entry;
    this.positions.set(entry.id, index);
  }

  offer(id: string, score: number) {
    let index = this.positions.get(id) ?? this.heap.length;
    const entry = this.heap[index] ?? { id, score, order: this.sequence++ };
    entry.score = score;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!before(entry, this.heap[parent]!)) break;
      this.put(index, this.heap[parent]!);
      index = parent;
    }
    this.put(index, entry);
  }

  pop(): string | undefined {
    const first = this.heap[0];
    if (!first) return;
    this.positions.delete(first.id);
    const last = this.heap.pop()!;
    if (this.heap.length) {
      let index = 0;
      while (2 * index + 1 < this.heap.length) {
        let child = 2 * index + 1;
        if (child + 1 < this.heap.length && before(this.heap[child+1]!, this.heap[child]!)) child++;
        if (!before(this.heap[child]!, last)) break;
        this.put(index, this.heap[child]!);
        index = child;
      }
      this.put(index, last);
    }
    return first.id;
  }
}
