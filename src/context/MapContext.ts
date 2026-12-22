import { createContext, useContext } from 'react';
import type { MapHandle } from '../types';
import type { BMapDriver } from '../drivers/types';
import type { BMapContextResult, ReadyMapHandle } from './BMapContext';

export interface MapContextValue {
  map: MapHandle | null;
  driver: BMapDriver;
}

export const MapContext = createContext<MapContextValue | null>(null);

type ReadyMapContext = {
  map: ReadyMapHandle | null;
  driver: NonNullable<BMapContextResult['driver']>;
};

export function useMapContext(): ReadyMapContext {
  const ctx = useContext(MapContext);
  if (!ctx) {
    throw new Error('[react-bmap] useMapContext must be used within <Map>');
  }
  return ctx as ReadyMapContext;
}
