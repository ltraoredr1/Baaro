
import { userError } from "../lib/userError.js";
import { useState, useEffect, useCallback, useRef } from "react";
import { Capacitor } from "@capacitor/core";

import {
  isNearbyAvailable,
  getNearbyDebug,
  startNearby,
  stopNearby,
  sendNearbyMessage,
  requestNearbyConnection,
  onNearbyEvent,
  acceptNearbyConnection,
  rejectNearbyConnection,
  pickNearbyFile,
  pickNearbyFiles,
  sendNearbyFile,
  cancelNearbyTransfer,
  openNearbyFile,
} from "../nearby.js";

function getErrorMessage(error) {
  if (error instanceof Error) return userError(error);
  if (typeof error === "string") return error;
  return "Une erreur inattendue est survenue avec Nearby.";
}

function normalizeEndpointId(event) {
  return event?.endpointId ?? event?.endpoint?.id ?? null;
}

const REQUEST_TIMEOUT_MS = 60_000;
const MAX_MESSAGE_IDS = 512;
const MAX_MESSAGE_HISTORY = 200;
const MAX_SCAN_WINDOW_MS = 5 * 60_000;
const PAYLOAD_ID_PATTERN = /^-?\d+$/;

export function useNearbyChat(displayName = "Utilisateur BAARO") {
  const [isNative, setIsNative] = useState(() =>
    Capacitor.isNativePlatform()
  );

  const [isAvailable, setIsAvailable] = useState(() =>
    isNearbyAvailable()
  );

  const [debug, setDebug] = useState(() => getNearbyDebug());
  const [isScanning, setIsScanning] = useState(false);
  const [devices, setDevices] = useState([]);
  const [pendingConnections, setPendingConnections] = useState([]);
  const [messages, setMessages] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [error, setError] = useState(null);
  const [isOperating, setIsOperating] = useState(false);

  const operationRef = useRef(null);
  const scanningRef = useRef(false);
  const scanTimerRef = useRef(null);
  const pendingTimersRef = useRef(new Map());
  const receivedMessageIdsRef = useRef(new Set());
  const requestedRef = useRef(new Set());
  const linkedRef = useRef(new Map());
  const reconnectRef = useRef(new Map());

  const refreshStatus = useCallback(() => {
    try {
      setIsNative(Capacitor.isNativePlatform());
      setIsAvailable(isNearbyAvailable());
      setDebug(getNearbyDebug());
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }, []);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  // Un changement d’onglet démonte OfflineTab. Sans ce nettoyage, le plugin
  // continuait à diffuser/découvrir en arrière-plan et l’écran suivant pouvait
  // hériter d’une session native que son état React ne connaissait plus.
  useEffect(() => {
    return () => {
      if (scanTimerRef.current) clearTimeout(scanTimerRef.current);
      pendingTimersRef.current.forEach((timer) => clearTimeout(timer));
      pendingTimersRef.current.clear();
      if (!scanningRef.current) return;
      scanningRef.current = false;
      void stopNearby().catch((err) => {
        console.warn("Impossible d'arrêter Nearby au démontage :", err);
      });
    };
  }, []);

  // Écoute les événements natifs lorsque le plugin est disponible.
  useEffect(() => {
    if (!isAvailable) return undefined;

    let listener;

    try {
      listener = onNearbyEvent("nearbyEvent", (event) => {
        if (!event || typeof event.type !== "string") return;

        const endpointId = normalizeEndpointId(event);

        switch (event.type) {
          case "STARTED":
            scanningRef.current = true;
            setIsScanning(true);
            break;

          case "STOPPED":
            if (scanTimerRef.current) clearTimeout(scanTimerRef.current);
            scanTimerRef.current = null;
            scanningRef.current = false;
            setIsScanning(false);
            setDevices([]);
            setPendingConnections([]);
            setTransfers([]);
            pendingTimersRef.current.forEach((timer) => clearTimeout(timer));
            pendingTimersRef.current.clear();
            receivedMessageIdsRef.current.clear();
            requestedRef.current.clear();
            linkedRef.current.clear();
            reconnectRef.current.clear();
            refreshStatus();
            break;

          case "DEVICE_FOUND": {
            if (!endpointId) return;

            if ((reconnectRef.current.get(event.deviceName) || 0) > Date.now()) {
              reconnectRef.current.delete(event.deviceName);
              requestedRef.current.add(endpointId);
              requestNearbyConnection(endpointId).catch((err) => {
                console.warn("Reconnexion Nearby impossible :", err);
              });
            }

            setDevices((previous) => {
              const existing = previous.find(
                (device) => device.endpointId === endpointId
              );

              if (existing) {
                if (!event.deviceName || existing.name === event.deviceName) {
                  return previous;
                }
                return previous.map((device) =>
                  device.endpointId === endpointId
                    ? {
                        ...device,
                        name: event.deviceName || device.name,
                      }
                    : device
                );
              }

              return [
                ...previous,
                {
                  endpointId,
                  name: event.deviceName || "Appareil inconnu",
                  status: "available",
                },
              ];
            });
            break;
          }

          case "DEVICE_CONNECTED": {
            if (!endpointId) return;
            if (requestedRef.current.has(endpointId) && event.deviceName) {
              linkedRef.current.set(endpointId, event.deviceName);
            }
            setPendingConnections((previous) =>
              previous.filter((request) => request.endpointId !== endpointId)
            );

            setDevices((previous) => {
              const existing = previous.some(
                (device) => device.endpointId === endpointId
              );

              if (!existing) {
                return [
                  ...previous,
                  {
                    endpointId,
                    name: event.deviceName || "Appareil inconnu",
                    status: "connected",
                  },
                ];
              }

              return previous.map((device) =>
                device.endpointId === endpointId
                  ? {
                      ...device,
                      name: event.deviceName || device.name,
                      status: "connected",
                    }
                  : device
              );
            });
            break;
          }

          case "DEVICE_LOST": {
            if (!endpointId) return;
            const linkedName = linkedRef.current.get(endpointId);
            if (linkedName) {
              linkedRef.current.delete(endpointId);
              reconnectRef.current.set(linkedName, Date.now() + 2 * 60_000);
            }
            const timer = pendingTimersRef.current.get(endpointId);
            if (timer) clearTimeout(timer);
            pendingTimersRef.current.delete(endpointId);
            setPendingConnections((previous) =>
              previous.filter((request) => request.endpointId !== endpointId)
            );

            setDevices((previous) =>
              previous.filter(
                (device) => device.endpointId !== endpointId
              )
            );
            setTransfers((previous) =>
              previous.filter((transfer) => transfer.endpointId !== endpointId)
            );
            break;
          }

          case "MESSAGE_RECEIVED": {
            if (typeof event.text !== "string") return;

            if (event.messageId) {
              const ids = receivedMessageIdsRef.current;
              if (ids.has(event.messageId)) return;
              ids.add(event.messageId);
              if (ids.size > MAX_MESSAGE_IDS) {
                ids.delete(ids.values().next().value);
              }
            }

            setMessages((previous) => [
              ...previous,
              {
                from: event.senderName || "Utilisateur inconnu",
                text: event.text,
                timestamp: event.timestamp || Date.now(),
                messageId: event.messageId || null,
                isMe: false,
              },
            ].slice(-MAX_MESSAGE_HISTORY));
            break;
          }

          case "TRANSFER_UPDATE": {
            const payloadId = String(event.payloadId ?? "");
            if (!PAYLOAD_ID_PATTERN.test(payloadId)) return;

            const status = String(event.status || "UNKNOWN").toUpperCase();

            if (status !== "IN_PROGRESS") {
              setTransfers((previous) =>
                previous.filter((transfer) => transfer.payloadId !== payloadId)
              );
              if (status === "FAILURE") {
                setError("Le transfert Nearby a échoué.");
              }
              break;
            }

            const update = {
              endpointId,
              payloadId,
              status,
              bytesTransferred: Number(event.bytesTransferred) || 0,
              totalBytes: Number(event.totalBytes) || 0,
              direction: event.direction === "outgoing" ? "outgoing" : "incoming",
              fileName: event.fileName || null,
              mimeType: event.mimeType || null,
              updatedAt: Date.now(),
            };

            setTransfers((previous) => {
              const existing = previous.find(
                (transfer) => transfer.payloadId === payloadId
              );
              return [
                ...previous.filter((transfer) => transfer.payloadId !== payloadId),
                {
                  ...update,
                  fileName: update.fileName || existing?.fileName || null,
                  mimeType: update.mimeType || existing?.mimeType || null,
                },
              ].slice(-100);
            });
            break;
          }

          case "FILE_RECEIVED": {
            if (typeof event.path !== "string" || !event.path) return;
            const payloadId = String(event.payloadId ?? "");
            setMessages((previous) => {
              if (
                payloadId &&
                previous.some((m) => m.type === "file" && m.payloadId === payloadId && !m.isMe)
              ) {
                return previous;
              }
              return [
                ...previous,
                {
                  type: "file",
                  from: event.senderName || "Utilisateur inconnu",
                  fileName: event.fileName || "fichier",
                  mimeType: event.mimeType || "application/octet-stream",
                  size: Number(event.size) || 0,
                  path: event.path,
                  payloadId,
                  timestamp: event.timestamp || Date.now(),
                  isMe: false,
                },
              ].slice(-MAX_MESSAGE_HISTORY);
            });
            break;
          }

          case "CONNECTION_REQUESTED": {
            if (!endpointId) return;
            const requestId = `${endpointId}-${Date.now()}-${Math.random()}`;
            const oldTimer = pendingTimersRef.current.get(endpointId);
            if (oldTimer) clearTimeout(oldTimer);
            pendingTimersRef.current.set(
              endpointId,
              setTimeout(() => {
                pendingTimersRef.current.delete(endpointId);
                setPendingConnections((previous) =>
                  previous.filter((request) => request.endpointId !== endpointId)
                );
              }, REQUEST_TIMEOUT_MS)
            );
            setPendingConnections((previous) => [
              ...previous.filter((request) => request.endpointId !== endpointId),
              {
                endpointId,
                requestId,
                deviceName: event.deviceName || "Appareil inconnu",
                authToken: event.authToken || null,
              },
            ]);
            break;
          }

          case "ERROR":
            if (endpointId) {
              setDevices((previous) =>
                previous.map((device) =>
                  device.endpointId === endpointId && device.status === "connecting"
                    ? { ...device, status: "available" }
                    : device
                )
              );
            }
            setError(
              typeof event.message === "string"
                ? event.message
                : "Erreur du service Nearby."
            );
            break;

          default:
            break;
        }
      });
    } catch (err) {
      setError(getErrorMessage(err));
    }

    return () => {
      try {
        listener?.remove?.();
      } catch (err) {
        console.warn("Impossible de retirer le listener Nearby :", err);
      }
    };
  }, [isAvailable, refreshStatus]);

  const start = useCallback(async () => {
    if (operationRef.current) {
      throw new Error("Une opération Nearby est déjà en cours.");
    }

    operationRef.current = "starting";
    setIsOperating(true);

    try {
      setError(null);

      if (!Capacitor.isNativePlatform()) {
        throw new Error(
          "Le chat Nearby nécessite une application native compatible."
        );
      }

      refreshStatus();

      if (!isNearbyAvailable()) {
        throw new Error(
          "Le plugin Nearby n'est pas disponible sur cet appareil."
        );
      }

      await startNearby(displayName);

      scanningRef.current = true;
      setIsScanning(true);
      if (scanTimerRef.current) clearTimeout(scanTimerRef.current);
      scanTimerRef.current = setTimeout(() => {
        scanTimerRef.current = null;
        if (!scanningRef.current || operationRef.current) return;
        scanningRef.current = false;
        setIsScanning(false);
        void stopNearby().catch((err) => {
          setError(getErrorMessage(err));
        });
      }, MAX_SCAN_WINDOW_MS);
      refreshStatus();
    } catch (err) {
      scanningRef.current = false;
      setIsScanning(false);

      const message = getErrorMessage(err);
      setError(message);

      throw err instanceof Error ? err : new Error(message);
    } finally {
      operationRef.current = null;
      setIsOperating(false);
    }
  }, [displayName, refreshStatus]);

  const stop = useCallback(async () => {
    if (operationRef.current) {
      throw new Error(
        "Une autre opération Nearby est déjà en cours."
      );
    }

    operationRef.current = "stopping";
    setIsOperating(true);

    try {
      setError(null);
      await stopNearby();

      if (scanTimerRef.current) clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
      scanningRef.current = false;
      setIsScanning(false);
      setDevices([]);
      setPendingConnections([]);
      refreshStatus();
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    } finally {
      operationRef.current = null;
      setIsOperating(false);
    }
  }, [refreshStatus]);

  const sendMessage = useCallback(async (text, endpointId = null) => {
    if (typeof text !== "string" || !text.trim()) {
      throw new Error("Le message ne peut pas être vide.");
    }

    try {
      setError(null);

      if (operationRef.current === "stopping") {
        throw new Error("Attends la fin de l'arrêt de Nearby avant d'envoyer un message.");
      }
      if (!scanningRef.current) {
        throw new Error("Démarre Nearby avant d'envoyer un message.");
      }

      const messageText = text.trim();

      await sendNearbyMessage(messageText, endpointId);

      setMessages((previous) => [
        ...previous,
        {
          from: "Moi",
          text: messageText,
          timestamp: Date.now(),
          isMe: true,
        },
      ].slice(-MAX_MESSAGE_HISTORY));
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    }
  }, []);

  const pickFile = useCallback(async (kind) => {
    try {
      setError(null);
      if (!scanningRef.current) {
        throw new Error("Démarre Nearby avant de choisir un fichier.");
      }
      return await pickNearbyFile(kind);
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    }
  }, []);

  const pickFiles = useCallback(async (kind) => {
    try {
      setError(null);
      if (!scanningRef.current) {
        throw new Error("Démarre Nearby avant de choisir un fichier.");
      }
      return await pickNearbyFiles(kind);
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    }
  }, []);

  const sendFile = useCallback(async (file, endpointId = null) => {
    try {
      setError(null);
      if (operationRef.current === "stopping") {
        throw new Error("Attends la fin de l'arrêt de Nearby avant d'envoyer un fichier.");
      }
      if (!scanningRef.current) {
        throw new Error("Démarre Nearby avant d'envoyer un fichier.");
      }

      const sent = await sendNearbyFile(file, endpointId);

      setMessages((previous) => [
        ...previous,
        {
          type: "file",
          from: "Moi",
          fileName: sent.fileName,
          mimeType: sent.mimeType,
          size: sent.size,
          path: typeof file.path === "string" ? file.path : null,
          payloadId: sent.payloadId,
          timestamp: Date.now(),
          isMe: true,
        },
      ].slice(-MAX_MESSAGE_HISTORY));

      return sent;
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    }
  }, []);

  const cancelTransfer = useCallback(async (payloadId) => {
    try {
      setError(null);
      await cancelNearbyTransfer(payloadId);
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    }
  }, []);

  const openFile = useCallback(async (path, mimeType) => {
    try {
      setError(null);
      await openNearbyFile(path, mimeType);
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    }
  }, []);

  const requestConnection = useCallback(async (endpointId) => {
    if (!endpointId) throw new Error("Identifiant de l’appareil manquant.");

    try {
      setError(null);
      requestedRef.current.add(endpointId);
      await requestNearbyConnection(endpointId);
      setDevices((previous) =>
        previous.map((device) =>
          device.endpointId === endpointId && device.status !== "connected"
            ? { ...device, status: "connecting" }
            : device
        )
      );
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    }
  }, []);

  const acceptConnection = useCallback(async (endpointId, authenticationConfirmed) => {
    if (!endpointId) {
      throw new Error("Identifiant de connexion manquant.");
    }

    try {
      setError(null);
      await acceptNearbyConnection(endpointId, authenticationConfirmed);
      const timer = pendingTimersRef.current.get(endpointId);
      if (timer) clearTimeout(timer);
      pendingTimersRef.current.delete(endpointId);
      setPendingConnections((previous) =>
        previous.filter((request) => request.endpointId !== endpointId)
      );
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    }
  }, []);

  const rejectConnection = useCallback(async (endpointId) => {
    if (!endpointId) {
      throw new Error("Identifiant de connexion manquant.");
    }

    try {
      setError(null);
      await rejectNearbyConnection(endpointId);
      const timer = pendingTimersRef.current.get(endpointId);
      if (timer) clearTimeout(timer);
      pendingTimersRef.current.delete(endpointId);
      setPendingConnections((previous) =>
        previous.filter((request) => request.endpointId !== endpointId)
      );
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err instanceof Error ? err : new Error(message);
    }
  }, []);

  return {
    isAvailable,
    isNative,
    debug,
    isOperating,
    isScanning,
    devices,
    pendingConnections,
    messages,
    transfers,
    error,
    refreshStatus,
    start,
    stop,
    sendMessage,
    pickFile,
    pickFiles,
    sendFile,
    cancelTransfer,
    openFile,
    requestConnection,
    acceptConnection,
    rejectConnection,
  };
}
