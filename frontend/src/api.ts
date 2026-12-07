import type { JSONContent } from '@tiptap/core';
import i18next from './i18n';

export interface Folder {
  path: string; name: string; specialUse: string | null; total: number; unseen: number;
  /** Hierarchy delimiter of the server ("/" or ".") and the parent's path ("" at the top). */
  delimiter: string; parentPath: string;
  /** False for container-only folders that hold subfolders but no messages. */
  selectable: boolean;
}
export type BulkAction = 'seen' | 'unseen' | 'flag' | 'unflag' | 'move' | 'delete' | 'archive' | 'junk' | 'notjunk';
export interface Addr { name: string; address: string }
export interface MessageSummary {
  id: string; subject: string; from: Addr; date: string | null;
  /** First recipient and how many there are (To + Cc), for the Sent and Drafts lists. */
  to?: Addr; toCount?: number;
  seen: boolean; flagged: boolean; hasAttachment: boolean;
}
export interface MessageList { uidValidity: string; total: number; items: MessageSummary[] }
export interface SearchAllResult { items: (MessageSummary & { folder: string })[]; total: number; truncated: boolean }
export interface MessageFull {
  id: string; subject: string; from: Addr[]; to: Addr[]; cc: Addr[]; bcc?: Addr[]; date: string | null;
  text: string; html: string | null;
  /** One-time link to the body on the separate render origin (FOX-045); absent when not set up. */
  renderUrl?: string;
  /** The HTML was too large or deeply nested to clean safely, so only text is shown. */
  htmlTooComplex?: boolean;
  attachments: { part: string; filename: string; size: number; contentType: string; inline: boolean }[];
}

export const PAGE_SIZE = 25;

export interface ContactEmail { email: string; label: '' | 'work' | 'home' | 'other' | string }
export interface ContactDraft { displayName: string; company: string; phone: string; emails: ContactEmail[] }
export interface Contact extends ContactDraft { id: string; groups?: { id: string; name: string }[] }
export interface ContactGroup { id: string; name: string; members: number }
export interface Suggestion { name: string; email: string; source: 'contact' | 'recent' }
export interface Preferences {
  displayName: string; theme: 'system' | 'light' | 'dark'; density: 'comfortable' | 'compact'; timeZone: string;
  rememberRecipients: boolean; spellCheck: boolean; onboarded: boolean; language: 'en' | 'ar' | 'ur' | 'hi' | 'fr' | 'es';
}
export interface SignatureRecord { id: string; name: string; content: JSONContent; isDefault: boolean }
export type SignatureDraft = Omit<SignatureRecord, 'id'>;
export interface OutgoingMessage {
  to: string[]; cc?: string[]; bcc?: string[]; subject: string; text: string; html?: string;
  inlineImages?: { contentId: string; filename: string; contentType: string; data: string }[];
  /** Regular file attachments (sent only; drafts do not keep them). */
  attachments?: { filename: string; contentType: string; data: string }[];
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

// The custom header is our CSRF token-less check (cookie is also SameSite=Strict).
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'same-origin',
    headers: { 'X-Requested-With': 'mintmail', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let msg: unknown = res.statusText;
    let code: string | undefined;
    // API error shape: { error: { code, message, requestId } }
    try { const body = await res.json(); msg = body?.error?.message ?? msg; code = body?.error?.code; } catch { /* ignore */ }
    // Server messages are English. In another interface language, show the translated
    // meaning of the error code instead; codes without a translation keep the server text.
    if (code && i18next.language !== 'en' && i18next.exists(`errors:${code}`)) msg = i18next.t(`errors:${code}`);
    throw new ApiError(res.status, String(msg), code);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

const q = (o: Record<string, string | number>) =>
  '?' + new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();

export const api = {
  login: (email: string, password: string) => call<{ email: string }>('POST', '/auth/login', { email, password }),
  logout: () => call<void>('POST', '/auth/logout'),
  me: () => call<{ email: string }>('GET', '/auth/me'),
  folders: () => call<Folder[]>('GET', '/mailboxes'),
  createFolder: (name: string, parent?: string) => call<{ path: string }>('POST', '/mailboxes', { name, parent }),
  renameFolder: (path: string, name: string) => call<{ path: string }>('PATCH', '/mailboxes', { path, name }),
  deleteFolder: (path: string) => call<void>('DELETE', `/mailboxes${q({ path })}`),
  quota: () => call<{ quota: { used: number; limit: number | null } | null }>('GET', '/mailboxes/quota'),
  /** One action on up to 500 messages of one folder; moves return the new ids (for Undo). */
  bulk: (ids: string[], action: BulkAction, target?: string) =>
    call<{ newIds: string[]; target?: string; created?: boolean }>('POST', '/messages/bulk', { ids, action, target }),
  list: (folder: string, page: number, search = '') =>
    call<MessageList>('GET', `/messages${q({ folder, page, pageSize: PAGE_SIZE, ...(search ? { q: search } : {}) })}`),
  searchAll: (search: string) => call<SearchAllResult>('GET', `/messages/search${q({ q: search })}`),
  // Message ids are opaque (folder + UIDVALIDITY + UID); a 409 folder_reset means reload the list.
  get: (id: string) => call<MessageFull>('GET', `/messages/${encodeURIComponent(id)}`),
  flag: (id: string, f: { seen?: boolean; flagged?: boolean }) => call<void>('PATCH', `/messages/${encodeURIComponent(id)}`, f),
  /** Moves to Trash (trashId for Undo) or, in Trash, deletes for good (trashId null). */
  remove: (id: string) => call<{ trashId: string | null }>('DELETE', `/messages/${encodeURIComponent(id)}`),
  move: (id: string, folder: string) => call<{ id: string | null }>('POST', `/messages/${encodeURIComponent(id)}/move`, { folder }),
  /** sentCopy: saved to Sent, kept by the server itself, no Sent folder, or the copy failed (the message was still sent). */
  send: (m: OutgoingMessage & { draftId?: string }) =>
    call<{ status: string; sentCopy?: 'saved' | 'server' | 'no_folder' | 'failed' }>('POST', '/messages/send', m),
  saveDraft: (m: OutgoingMessage & { replaceId?: string }) => call<{ id: string }>('POST', '/drafts', m),
  deleteDraft: (id: string) => call<void>('DELETE', `/drafts/${encodeURIComponent(id)}`),
  clearRecent: () => call<void>('DELETE', '/contacts/recent'),
  contacts: (search: string, page: number, group?: string | null) =>
    call<{ items: Contact[]; total: number }>('GET', `/contacts${q({ page, ...(search ? { q: search } : {}), ...(group ? { group } : {}) })}`),
  contact: (id: string) => call<Contact>('GET', `/contacts/${encodeURIComponent(id)}`),
  suggest: (text: string) => call<Suggestion[]>('GET', `/contacts/suggest${q({ q: text })}`),
  groups: () => call<{ items: ContactGroup[] }>('GET', '/contacts/groups'),
  createGroup: (name: string) => call<ContactGroup>('POST', '/contacts/groups', { name }),
  renameGroup: (id: string, name: string) => call<{ id: string; name: string }>('PUT', `/contacts/groups/${encodeURIComponent(id)}`, { name }),
  deleteGroup: (id: string) => call<void>('DELETE', `/contacts/groups/${encodeURIComponent(id)}`),
  addToGroup: (groupId: string, contactId: string) => call<void>('POST', `/contacts/groups/${encodeURIComponent(groupId)}/members`, { contactId }),
  removeFromGroup: (groupId: string, contactId: string) =>
    call<void>('DELETE', `/contacts/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(contactId)}`),
  groupAddresses: (id: string) => call<{ emails: string[] }>('GET', `/contacts/groups/${encodeURIComponent(id)}/addresses`),
  createContact: (c: ContactDraft) => call<Contact>('POST', '/contacts', c),
  updateContact: (id: string, c: ContactDraft) => call<Contact>('PUT', `/contacts/${encodeURIComponent(id)}`, c),
  deleteContact: (id: string) => call<void>('DELETE', `/contacts/${encodeURIComponent(id)}`),
  importContacts: (vcard: string, duplicates: 'skip' | 'add') =>
    call<{ imported: number; skipped: number; errors: string[] }>('POST', '/contacts/import', { vcard, duplicates }),
  importContactsCsv: (csv: string, mapping: { email: number[] } & Partial<Record<'name' | 'firstName' | 'lastName' | 'phone' | 'company', number>>, hasHeader: boolean, duplicates: 'skip' | 'add') =>
    call<{ imported: number; skipped: number; errors: string[] }>('POST', '/contacts/import-csv', { csv, mapping, hasHeader, duplicates }),
  exportContactsUrl: (ids?: string[]) => `/api/v1/contacts/export${ids?.length ? q({ ids: ids.join(',') }) : ''}`,
  preferences: () => call<Preferences>('GET', '/preferences'),
  savePreferences: (p: Partial<Preferences>) => call<Preferences>('PATCH', '/preferences', p),
  resetPreferences: () => call<void>('DELETE', '/preferences'),
  signatures: () => call<SignatureRecord[]>('GET', '/signatures'),
  createSignature: (s: SignatureDraft) => call<SignatureRecord>('POST', '/signatures', s),
  updateSignature: (id: string, s: SignatureDraft) => call<SignatureRecord>('PUT', `/signatures/${encodeURIComponent(id)}`, s),
  deleteSignature: (id: string) => call<void>('DELETE', `/signatures/${encodeURIComponent(id)}`),
  attachmentUrl: (id: string, part: string) =>
    `/api/v1/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(part)}`,
  rawMessageUrl: (id: string) => `/api/v1/messages/${encodeURIComponent(id)}/raw`,
};
