/** Runs tasks in the order in which they come, only some at the same time. */
export class Queue {
  private readonly most: number;
  private readonly waiting: Array<() => void> = [];
  private running = 0;

  constructor(most: number) {
    this.most = most;
  }

  async run<Result>(task: () => Promise<Result>): Promise<Result> {
    if (this.running < this.most) {
      this.running += 1;
    } else {
      const { promise, resolve } = Promise.withResolvers<null>();
      this.waiting.push(() => {
        resolve(null);
      });
      await promise;
    }
    try {
      return await task();
    } finally {
      // Whoever waits longest gets this place.
      const start = this.waiting.shift();
      if (start === undefined) {
        this.running -= 1;
      } else {
        start();
      }
    }
  }
}
