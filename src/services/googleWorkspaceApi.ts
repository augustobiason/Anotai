import {
  parseGmailMessage,
  sanitizeExternalUrl,
  sortAndUnifyCalendarEvents,
  type CalendarEventWritePayload,
  type GmailMessageParsed,
  type GmailMessageRaw,
  type GoogleCalendarEventItem,
  type GoogleCalendarListItem,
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
// Google Calendar v3 (CalendarList.List + multi-calendar Events.List)
// ---------------------------------------------------------------------------

interface CalendarListApiResponse {
  items?: Array<{
    id: string;
    summary?: string;
    summaryOverride?: string;
    description?: string;
    backgroundColor?: string;
    foregroundColor?: string;
    accessRole?: string;
    primary?: boolean;
    selected?: boolean;
    hidden?: boolean;
  }>;
  nextPageToken?: string;
}

interface CalendarEventsListResponse {
  items?: GoogleCalendarEventItem[];
}

export async function listGoogleCalendarList(
  accessToken: string
): Promise<GoogleCalendarListItem[]> {
  const collected: GoogleCalendarListItem[] = [];
  let pageToken: string | undefined = undefined;
  let guard = 0;

  do {
    const params = new URLSearchParams({
      maxResults: '250',
      showHidden: 'false',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }
    const data = await googleFetchJson<CalendarListApiResponse>(
      `https://www.googleapis.com/calendar/v3/users/me/calendarList?${params.toString()}`,
      accessToken
    );

    for (const item of data.items ?? []) {
      if (!item.id || item.hidden) continue;
      collected.push({
        id: item.id,
        summary: (item.summaryOverride || item.summary || item.id).trim(),
        summaryOverride: item.summaryOverride,
        description: item.description,
        backgroundColor: item.backgroundColor,
        foregroundColor: item.foregroundColor,
        accessRole: item.accessRole || 'reader',
        primary: Boolean(item.primary),
        selected: item.selected,
        hidden: item.hidden,
      });
    }

    pageToken = data.nextPageToken;
    guard += 1;
  } while (pageToken && guard < 10);

  const roleRank = (role: string) => {
    if (role === 'owner') return 0;
    if (role === 'writer') return 1;
    if (role === 'reader') return 2;
    return 3;
  };

  return collected.sort((a, b) => {
    if (Boolean(a.primary) !== Boolean(b.primary)) return a.primary ? -1 : 1;
    const rankDiff = roleRank(a.accessRole) - roleRank(b.accessRole);
    if (rankDiff !== 0) return rankDiff;
    return a.summary.localeCompare(b.summary, 'pt-BR');
  });
}

export async function listGoogleCalendarEvents(
  accessToken: string,
  timeMin: string,
  timeMax: string,
  maxResults = 40,
  calendar: string | Pick<GoogleCalendarListItem, 'id' | 'summary' | 'backgroundColor'> = 'primary'
): Promise<GoogleCalendarEventItem[]> {
  const calendarId = typeof calendar === 'string' ? calendar : calendar.id;
  const calendarSummary = typeof calendar === 'string' ? undefined : calendar.summary;
  const calendarBackgroundColor =
    typeof calendar === 'string' ? undefined : calendar.backgroundColor;

  const params = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(maxResults),
  });
  const encodedCalendarId = encodeURIComponent(calendarId || 'primary');
  const data = await googleFetchJson<CalendarEventsListResponse>(
    `https://www.googleapis.com/calendar/v3/calendars/${encodedCalendarId}/events?${params.toString()}`,
    accessToken
  );
  return (data.items ?? [])
    .filter((ev) => ev.status !== 'cancelled')
    .map((ev) => ({
      ...ev,
      calendarId: calendarId || 'primary',
      calendarSummary: calendarSummary ?? ev.calendarSummary,
      calendarBackgroundColor: calendarBackgroundColor ?? ev.calendarBackgroundColor,
    }));
}

export async function listGoogleEventsAcrossCalendars(
  accessToken: string,
  params: {
    calendars: Array<Pick<GoogleCalendarListItem, 'id' | 'summary' | 'backgroundColor'>>;
    timeMin: string;
    timeMax: string;
    maxResultsPerCalendar?: number;
  }
): Promise<{
  events: GoogleCalendarEventItem[];
  failedCalendars: Array<{ id: string; summary: string; error: string }>;
}> {
  const targets =
    params.calendars.length > 0
      ? params.calendars
      : [{ id: 'primary', summary: 'Agenda principal' }];
  const maxResults = params.maxResultsPerCalendar ?? 40;

  const settled = await Promise.all(
    targets.map(async (cal) => {
      try {
        const events = await listGoogleCalendarEvents(
          accessToken,
          params.timeMin,
          params.timeMax,
          maxResults,
          cal
        );
        return { ok: true as const, events };
      } catch (err) {
        if (err instanceof GoogleWorkspaceAuthExpiredError) {
          throw err;
        }
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Falha ao consultar eventos desta agenda.';
        return {
          ok: false as const,
          failure: { id: cal.id, summary: cal.summary, error: message },
        };
      }
    })
  );

  const allEvents: GoogleCalendarEventItem[] = [];
  const failedCalendars: Array<{ id: string; summary: string; error: string }> = [];

  for (const item of settled) {
    if (item.ok) {
      allEvents.push(...item.events);
    } else {
      failedCalendars.push(item.failure);
    }
  }

  return {
    events: sortAndUnifyCalendarEvents(allEvents),
    failedCalendars,
  };
}

export async function createGoogleCalendarEvent(
  accessToken: string,
  payload: CalendarEventWritePayload,
  calendarId = 'primary'
): Promise<GoogleCalendarEventItem> {
  const encodedCalendarId = encodeURIComponent(calendarId || 'primary');
  const created = await googleFetchJson<GoogleCalendarEventItem>(
    `https://www.googleapis.com/calendar/v3/calendars/${encodedCalendarId}/events`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return { ...created, calendarId: calendarId || 'primary' };
}

export async function updateGoogleCalendarEvent(
  accessToken: string,
  eventId: string,
  payload: CalendarEventWritePayload,
  calendarId = 'primary'
): Promise<GoogleCalendarEventItem> {
  const encodedCalendarId = encodeURIComponent(calendarId || 'primary');
  const encodedId = encodeURIComponent(eventId);
  const updated = await googleFetchJson<GoogleCalendarEventItem>(
    `https://www.googleapis.com/calendar/v3/calendars/${encodedCalendarId}/events/${encodedId}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return { ...updated, calendarId: calendarId || 'primary' };
}

export async function deleteGoogleCalendarEvent(
  accessToken: string,
  eventId: string,
  calendarId = 'primary'
): Promise<void> {
  const encodedCalendarId = encodeURIComponent(calendarId || 'primary');
  const encodedId = encodeURIComponent(eventId);
  await googleFetchJson<void>(
    `https://www.googleapis.com/calendar/v3/calendars/${encodedCalendarId}/events/${encodedId}`,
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
        setMimeTypes?: (mimeTypes: string) => unknown;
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

export interface OpenDrivePickerOptions {
  mimeTypes?: string[];
  multiselect?: boolean;
  selectFolders?: boolean;
}

/**
 * Opens the official Google Picker widget without a developer key (per workspace-integration skill).
 * Gives access ONLY to files/folders explicitly selected by the user.
 */
export async function openGoogleDrivePicker(
  accessToken: string,
  options: OpenDrivePickerOptions = {}
): Promise<PickedDriveFile[]> {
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

  const { mimeTypes, multiselect = true, selectFolders = true } = options;

  return new Promise<PickedDriveFile[]>((resolve) => {
    const docsView = new pickerNs.DocsView(pickerNs.ViewId.DOCS);
    docsView.setIncludeFolders(true);
    docsView.setSelectFolderEnabled(selectFolders);
    if (mimeTypes && mimeTypes.length > 0 && typeof docsView.setMimeTypes === 'function') {
      docsView.setMimeTypes(mimeTypes.join(','));
    }

    const builder = new pickerNs.PickerBuilder();
    builder.addView(docsView);
    if (multiselect && pickerNs.Feature?.MULTISELECT_ENABLED) {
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

// ---------------------------------------------------------------------------
// Google Drive v3 File Download & Folder Backup Operations
// ---------------------------------------------------------------------------

export interface DriveFolderRef {
  id: string;
  name: string;
  webViewLink?: string;
}

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
}

export interface DownloadedDriveFile {
  buffer: ArrayBuffer;
  resolvedName: string;
  resolvedMimeType: string;
}

const GOOGLE_SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document';
const GOOGLE_FOLDER_MIME = 'application/vnd.google-apps.folder';

export async function downloadGoogleDriveFile(
  accessToken: string,
  fileId: string,
  mimeType: string,
  fileName: string
): Promise<DownloadedDriveFile> {
  const encodedId = encodeURIComponent(fileId);
  let url = `https://www.googleapis.com/drive/v3/files/${encodedId}?alt=media&supportsAllDrives=true`;
  let resolvedName = fileName;
  let resolvedMimeType = mimeType;

  if (mimeType === GOOGLE_SHEET_MIME) {
    url = `https://www.googleapis.com/drive/v3/files/${encodedId}/export?mimeType=${encodeURIComponent(
      'text/csv'
    )}`;
    resolvedMimeType = 'text/csv';
    if (!resolvedName.toLowerCase().endsWith('.csv')) {
      resolvedName = `${resolvedName}.csv`;
    }
  } else if (mimeType === GOOGLE_DOC_MIME) {
    url = `https://www.googleapis.com/drive/v3/files/${encodedId}/export?mimeType=${encodeURIComponent(
      'text/plain'
    )}`;
    resolvedMimeType = 'text/plain';
    if (!resolvedName.toLowerCase().endsWith('.txt')) {
      resolvedName = `${resolvedName}.txt`;
    }
  }

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 401) {
    throw new GoogleWorkspaceAuthExpiredError();
  }
  if (!res.ok) {
    let errMsg = `Falha ao baixar arquivo do Google Drive (HTTP ${res.status}).`;
    try {
      const json = (await res.json()) as { error?: { message?: string } };
      if (json?.error?.message) errMsg = json.error.message;
    } catch {
      // ignore non-json error body
    }
    throw new GoogleWorkspaceApiError(errMsg, res.status);
  }

  const buffer = await res.arrayBuffer();
  return { buffer, resolvedName, resolvedMimeType };
}

export async function findOrCreateDriveFolder(
  accessToken: string,
  folderName: string
): Promise<DriveFolderRef> {
  const escaped = folderName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = `mimeType='${GOOGLE_FOLDER_MIME}' and name='${escaped}' and trashed=false`;
  const params = new URLSearchParams({
    q,
    spaces: 'drive',
    fields: 'files(id,name,webViewLink)',
    pageSize: '5',
  });

  const existing = await googleFetchJson<{ files?: DriveFolderRef[] }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );

  if (existing.files && existing.files.length > 0) {
    return existing.files[0];
  }

  return googleFetchJson<DriveFolderRef>(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        name: folderName,
        mimeType: GOOGLE_FOLDER_MIME,
      }),
    }
  );
}

export async function listDriveFilesInFolder(
  accessToken: string,
  folderId: string,
  maxResults = 15
): Promise<DriveFileSummary[]> {
  const escapedId = folderId.replace(/'/g, '');
  const params = new URLSearchParams({
    q: `'${escapedId}' in parents and trashed=false`,
    orderBy: 'modifiedTime desc',
    pageSize: String(maxResults),
    fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink)',
  });
  const data = await googleFetchJson<{ files?: DriveFileSummary[] }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );
  return data.files ?? [];
}

export async function uploadFileToDriveFolder(
  accessToken: string,
  params: {
    name: string;
    mimeType: string;
    content: Blob | string;
    folderId?: string;
    existingFileId?: string;
  }
): Promise<DriveFileSummary> {
  const boundary = `anotai_drive_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const metadata: Record<string, unknown> = {
    name: params.name,
    mimeType: params.mimeType,
  };
  if (params.folderId && !params.existingFileId) {
    metadata.parents = [params.folderId];
  }

  const contentBlob =
    typeof params.content === 'string'
      ? new Blob([params.content], { type: params.mimeType })
      : params.content;

  const bodyBlob = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
    JSON.stringify(metadata),
    `\r\n--${boundary}\r\nContent-Type: ${params.mimeType}\r\n\r\n`,
    contentBlob,
    `\r\n--${boundary}--`,
  ]);

  const url = params.existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        params.existingFileId
      )}?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size,webViewLink`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size,webViewLink';

  const res = await fetch(url, {
    method: params.existingFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: bodyBlob,
  });

  if (res.status === 401) {
    throw new GoogleWorkspaceAuthExpiredError();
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
      `Falha ao enviar arquivo para o Google Drive (HTTP ${res.status}).`;
    throw new GoogleWorkspaceApiError(errMsg, res.status);
  }

  return parsed as DriveFileSummary;
}

