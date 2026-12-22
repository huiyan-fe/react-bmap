import { useBMapContext, type BMapContextResult } from '../context/BMapContext';

/** 拿 driver（可能为 null，未就绪时） */
export function useDriver(): BMapContextResult['driver'] {
  return useBMapContext().driver;
}
