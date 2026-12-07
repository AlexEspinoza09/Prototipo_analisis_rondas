import * as Location from 'expo-location';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { Alert } from 'react-native';

import { api, ApiError } from '../api/client';
import type { PatrolSession, RouteItem } from '../api/types';
import { deleteKv, getKv, setKv } from '../db/local';
import { isOfflineMode } from '../offline/offlineMode';
import { resumeTracking, startTracking, stopTracking } from '../tracking/locationTask';
import { flushNow, startSync, stopSync } from '../tracking/sync';

export interface ActivePatrol {
  sessionId: number;
  route: RouteItem;
  scannedCheckpointIds: number[];
}

interface PatrolState {
  patrol: ActivePatrol | null;
  loading: boolean;
  startPatrol: (route: RouteItem, deviceId: string) => Promise<void>;
  endPatrol: () => Promise<void>;
  registerScan: (checkpointId: number) => void;
}

const PatrolContext = createContext<PatrolState | null>(null);

const KV_KEY = 'active_patrol';

/** Throws with a message for the guard when tracking cannot run in background. */
async function requireLocationPermissions(): Promise<void> {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (foreground.status !== 'granted') {
    throw new Error('La aplicación necesita el permiso de ubicación para registrar la ronda.');
  }
  const background = await Location.requestBackgroundPermissionsAsync();
  if (background.status !== 'granted') {
    throw new Error(
      'Active la opción "Permitir todo el tiempo" en el permiso de ubicación para registrar la ronda en segundo plano.',
    );
  }
}

function readSavedPatrol(): ActivePatrol | null {
  const raw = getKv(KV_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ActivePatrol;
  } catch {
    deleteKv(KV_KEY);
    return null;
  }
}

export function PatrolProvider({ children }: { children: ReactNode }) {
  const [patrol, setPatrol] = useState<ActivePatrol | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Resume a patrol that survived an app restart.
    const saved = readSavedPatrol();
    if (saved && saved.sessionId < 0 && !isOfflineMode()) {
      // Negative ids are offline test rounds (see db/local.ts). Outside offline
      // mode the backend has never seen this one — e.g. Android restored it
      // from a backup of a test build — so it can be neither recorded nor closed.
      deleteKv(KV_KEY);
      void stopTracking();
    } else if (saved) {
      setPatrol(saved);
      startSync();
      // GPS and sensors do not survive a phone reboot: without this the round
      // stays on screen while nothing is recorded.
      requireLocationPermissions()
        .then(() => resumeTracking(saved.sessionId))
        .catch((error: unknown) => {
          Alert.alert(
            'La ronda no se está registrando',
            error instanceof Error ? error.message : String(error),
          );
        });
    }
    setLoading(false);
  }, []);

  const persist = (value: ActivePatrol | null) => {
    setPatrol(value);
    if (value === null) {
      deleteKv(KV_KEY);
    } else {
      setKv(KV_KEY, JSON.stringify(value));
    }
  };

  const startPatrol = useCallback(async (route: RouteItem, deviceId: string) => {
    await requireLocationPermissions();
    const session = await api<PatrolSession>('/sessions/start', {
      method: 'POST',
      body: JSON.stringify({ route_id: route.id, device_id: deviceId }),
    });
    await startTracking(session.id);
    startSync();
    persist({ sessionId: session.id, route, scannedCheckpointIds: [] });
  }, []);

  const endPatrol = useCallback(async () => {
    if (!patrol) return;
    await stopTracking();
    await flushNow();
    stopSync();
    try {
      await api(`/sessions/${patrol.sessionId}/end`, { method: 'POST' });
    } catch (error) {
      // 404: the backend does not know the session; 409: it is already closed.
      // Either way there is nothing left to close, so the phone must let go of
      // it instead of keeping the guard stuck in a round that cannot end.
      const nothingToClose =
        error instanceof ApiError && (error.status === 404 || error.status === 409);
      if (!nothingToClose) throw error;
    }
    persist(null);
  }, [patrol]);

  const registerScan = useCallback(
    (checkpointId: number) => {
      if (!patrol) return;
      if (patrol.scannedCheckpointIds.includes(checkpointId)) return;
      persist({
        ...patrol,
        scannedCheckpointIds: [...patrol.scannedCheckpointIds, checkpointId],
      });
    },
    [patrol],
  );

  return (
    <PatrolContext.Provider value={{ patrol, loading, startPatrol, endPatrol, registerScan }}>
      {children}
    </PatrolContext.Provider>
  );
}

export function usePatrol(): PatrolState {
  const ctx = useContext(PatrolContext);
  if (!ctx) throw new Error('usePatrol must be used inside PatrolProvider');
  return ctx;
}
