// What Node 18 has of ES2023. The whole ES2023 library would also allow toSorted and the like, which came with Node 20.
interface Array<T> {
  findLast(matches: (value: T, index: number, array: T[]) => unknown): T | undefined;
  findLastIndex(matches: (value: T, index: number, array: T[]) => unknown): number;
}
