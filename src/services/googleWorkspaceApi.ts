import {
  parseGmailMessage,
  sanitizeExternalUrl,
  type CalendarEventWritePayload,
  type GmailMessageParsed,
  type GmailMessageRaw,
  type GoogleCalendarEventItem,
} from '../utils/googleWorkspace';

export class GoogleWorkspaceAuthExpiredError extends Error {
  constructor() {
    super('Sessão Google expirada. Reconecte sua conta para continuar.');
    this.name = 'GoogleWorkspaceAuthExpiredError';
  }
}

export class GoogleWorkspaceApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'GoogleWorkspaceApiError';
    this.status = status;
  }
}

async function googleFetchJson<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (res.status === 401) {
    throw new GoogleWorkspaceAuthExpiredError();
  }

  if (res.status === 204) {
    return undefined as unknown as T;
  }

  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const errMsg =
      (parsed as { error?: { message?: string } } | null)?.error?.message ||
      `Falha ao comunicar com o Google (HTTP ${res.status}).`;
    throw new GoogleWorkspaceApiError(errMsg, res.status);
  }

  return parsed as T;
}

// ---------------------------------------------------------------------------
// Google Calendar v3 (primary calendar, explicit user confirmation on writes)
// ---------------------------------------------------------------------------

interface CalendarEventsListResponse {
  items?: GoogleCalendarEventItem[];
}

export async function listGoogleCalendarEvents(
  accessToken: string,
  timeMin: string,
  timeMax: string,
  maxResults = 40
): Promise<GoogleCalendarEventItem[]> {
  const params = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(maxResults),
  });
  const data = await googleFetchJson<CalendarEventsListResponse>(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
    accessToken
  );
  return (data.items ?? []).filter((ev) => ev.status !== 'cancelled');
}

export async function createGoogleCalendarEvent(
  accessToken: string,
  payload: CalendarEventWritePayload
): Promise<GoogleCalendarEventItem> {
  return googleFetchJson<GoogleCalendarEventItem>(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function updateGoogleCalendarEvent(
  accessToken: string,
  eventId: string,
  payload: CalendarEventWritePayload
): Promise<GoogleCalendarEventItem> {
  const encodedId = encodeURIComponent(eventId);
  return googleFetchJson<GoogleCalendarEventItem>(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodedId}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteGoogleCalendarEvent(
  accessToken: string,
  eventId: string
): Promise<void> {
  const encodedId = encodeURIComponent(eventId);
  await googleFetchJson<void>(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodedId}`,
    accessToken,
    { method: 'DELETE' }
  );
}

// ---------------------------------------------------------------------------
// Gmail v1 (manual on-demand search & fetch only — zero automatic scanning)
// ---------------------------------------------------------------------------

interface GmailListResponse {
  messages?: Array<{ id: string; threadId?: string }>;
}

export async function searchGmailMessagesManual(
  accessToken: string,
  query: string,
  maxResults = 12
): Promise<GmailMessageParsed[]> {
  const cleanQuery = query.trim();
  const params = new URLSearchParams({
    maxResults: String(Math.min(Math.max(1, maxResults), 25)),
  });
  if (cleanQuery) {
    params.set('q', cleanQuery);
  }
  const list = await googleFetchJson<GmailListResponse>(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
    accessToken
  );
  const stubs = list.messages ?? [];
  if (stubs.length === 0) return [];

  const details = await Promise.all(
    stubs.map(async (stub) => {
      const metaParams = new URLSearchParams({
        format: 'metadata',
      });
      metaParams.append('metadataHeaders', 'Subject');
      metaParams.append('metadataHeaders', 'From');
      metaParams.append('metadataHeaders', 'Date');
      const raw = await googleFetchJson<GmailMessageRaw>(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
          stub.id
        )}?${metaParams.toString()}`,
        accessToken
      );
      return parseGmailMessage(raw);
    })
  );

  return details.sort((a, b) => b.dateIso.localeCompare(a.dateIso));
}

export async function fetchGmailMessageFull(
  accessToken: string,
  messageId: string
): Promise<GmailMessageParsed> {
  const raw = await googleFetchJson<GmailMessageRaw>(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
      messageId
    )}?format=full`,
    accessToken
  );
  return parseGmailMessage(raw);
}

// ---------------------------------------------------------------------------
// Google Picker API (selective Drive file/folder picking — NO developer key)
// ---------------------------------------------------------------------------

export interface PickedDriveFile {
  id: string;
  name: string;
  mimeType: string;
  url?: string;
  sizeBytes?: number;
}

interface GooglePickerWindow extends Window {
  gapi?: {
    load: (name: string, opts: { callback: () => void; onerror?: () => void }) => void;
  };
  google?: {
    picker?: {
      ViewId: { DOCS: string; FOLDERS?: string };
      Feature: { MULTISELECT_ENABLED: string };
      Action: { PICKED: string; CANCEL: string };
      DocsView: new (viewId?: string) => {
        setIncludeFolders: (v: boolean) => unknown;
        setSelectFolderEnabled: (v: boolean) => unknown;
      };
      PickerBuilder: new () => {
        addView: (view: unknown) => unknown;
        enableFeature: (feature: string) => unknown;
        setLocale: (locale: string) => unknown;
        setOAuthToken: (token: string) => unknown;
        setOrigin: (origin: string) => unknown;
        setCallback: (
          cb: (data: {
            action: string;
            docs?: Array<{
              id?: string;
              name?: string;
              mimeType?: string;
              url?: string;
              sizeBytes?: number;
            }>;
          }) => void
        ) => unknown;
        build: () => { setVisible: (visible: boolean) => void };
      };
    };
  };
}

let pickerLoadPromise: Promise<void> | null = null;

function ensureGapiPickerLoaded(): Promise<void> {
  const w = window as unknown as GooglePickerWindow;
  if (w.google?.picker?.PickerBuilder) {
    return Promise.resolve();
  }
  if (pickerLoadPromise) return pickerLoadPromise;

  pickerLoadPromise = new Promise<void>((resolve, reject) => {
    const loadPickerModule = () => {
      if (!w.gapi) {
        pickerLoadPromise = null;
        reject(new Error('Biblioteca Google Picker indisponível.'));
        return;
      }
      w.gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => {
          pickerLoadPromise = null;
          reject(new Error('Não foi possível carregar o seletor do Google Drive.'));
        },
      });
    };

    if (w.gapi) {
      loadPickerModule();
      return;
    }

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://apis.google.com/js/api.js"]'
    );
    if (existing) {
      existing.addEventListener('load', loadPickerModule, { once: true });
      existing.addEventListener(
        'error',
        () => {
          pickerLoadPromise = null;
          reject(new Error('Falha de rede ao carregar o seletor do Google Drive.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = loadPickerModule;
    script.onerror = () => {
      pickerLoadPromise = null;
      reject(new Error('Falha de rede ao carregar o seletor do Google Drive.'));
    };
    document.head.appendChild(script);
  });

  return pickerLoadPromise;
}

/**
 * Opens the official Google Picker widget without a developer key (per workspace-integration skill).
 * Gives access ONLY to files/folders explicitly selected by the user.
 */
export async function openGoogleDrivePicker(accessToken: string): Promise<PickedDriveFile[]> {
  await ensureGapiPickerLoaded();
  const w = window as unknown as GooglePickerWindow;
  const pickerNs = w.google?.picker;
  if (!pickerNs) {
    throw new Error('Seletor do Google Drive não inicializado.');
  }

  const loc = window.location as Location & { ancestorOrigins?: DOMStringList };
  const pickerOrigin =
    loc.ancestorOrigins && loc.ancestorOrigins.length > 0
      ? loc.ancestorOrigins[loc.ancestorOrigins.length - 1]
      : window.location.origin;

  return new Promise<PickedDriveFile[]>((resolve) => {
    const docsView = new pickerNs.DocsView(pickerNs.ViewId.DOCS);
    docsView.setIncludeFolders(true);
    docsView.setSelectFolderEnabled(true);

    const builder = new pickerNs.PickerBuilder();
    builder.addView(docsView);
    if (pickerNs.Feature?.MULTISELECT_ENABLED) {
      builder.enableFeature(pickerNs.Feature.MULTISELECT_ENABLED);
    }
    builder.setLocale('pt-BR');
    builder.setOAuthToken(accessToken);
    builder.setOrigin(pickerOrigin);
    builder.setCallback((data) => {
      if (data.action === pickerNs.Action.PICKED && Array.isArray(data.docs)) {
        const picked: PickedDriveFile[] = data.docs
          .filter((d) => Boolean(d.id && d.name))
          .map((d) => ({
            id: String(d.id),
            name: String(d.name),
            mimeType: String(d.mimeType || 'application/octet-stream'),
            url: sanitizeExternalUrl(d.url),
            sizeBytes: typeof d.sizeBytes === 'number' ? d.sizeBytes : undefined,
          }));
        resolve(picked);
      } else if (data.action === pickerNs.Action.CANCEL) {
        resolve([]);
      }
    });

    const picker = builder.build();
    picker.setVisible(true);
  });
}
