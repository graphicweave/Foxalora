import { useCallback, useEffect, useRef, useState, type CSSProperties, type DragEvent, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, type BulkAction, type Folder, type MessageFull, type MessageSummary, PAGE_SIZE } from '../api';
import { folderIcon, folderLabel, folderRows, formatBytes, isProtected, moveTargets, restoreTarget } from '../mail/folders';
import { avatarOf, displayName, formatAddr, forwardSubject, fullDate, replyAllRecipients, replySubject, shortDate } from '../mail/format';
import { useConfirm } from '../ui/confirm-context';
import { Icon, Logo } from '../ui/icons';
import { Menu, type MenuItem } from '../ui/Menu';
import { useToast } from '../ui/toast-context';
import type { ComposeInit } from './Compose';
import FolderDialog from './FolderDialog';
import MessageView from './MessageView';

interface ListState { items: (MessageSummary & { folder?: string })[]; total: number }
type Dialog = { mode: 'create'; parent?: Folder } | { mode: 'rename'; folder: Folder } | null;

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// m.html was sanitized by the server; plain-text messages are escaped here.
const quotedHtml = (m: MessageFull) => m.html ?? esc(m.text).replace(/\n/g, '<br>');
const DRAG_TYPE = 'application/x-mintmail-messages';

export default function Mailbox({ email, onCompose, version }: { email: string; onCompose: (init: ComposeInit) => void; version: number }) {
  const { t } = useTranslation('mail');
  const confirm = useConfirm();
  const toast = useToast();
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folder, setFolder] = useState('INBOX');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState(''); // text in the box
  const [query, setQuery] = useState(''); // search that produced the list
  const [scope, setScope] = useState<'folder' | 'all'>('folder'); // where a search looks
  const [truncated, setTruncated] = useState(false); // all-folder search hit its caps
  const [list, setList] = useState<ListState>({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [msg, setMsg] = useState<MessageFull | null>(null);
  const [msgError, setMsgError] = useState('');
  const [drawer, setDrawer] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [quota, setQuota] = useState<{ used: number; limit: number | null } | null>(null);
  // Only the newest list or message request may update the screen.
  const listSeq = useRef(0);
  const openSeq = useRef(0);
  // Where the list is, for refreshes started elsewhere (a draft saved, a message sent).
  const view = useRef({ folder: 'INBOX', page: 1, query: '', scope: 'folder' as 'folder' | 'all' });
  // Where messages deleted in this session came from (Trash id -> folder), for Restore.
  // A stable Map (never re-renders); kept in state so menu callbacks built during render may use it.
  const [origins] = useState(() => new Map<string, string>());
  const lastChecked = useRef<string | null>(null);

  const current = folders.find((f) => f.path === folder);
  const role = current?.specialUse;
  const label = current ? folderLabel(current) : folder === 'INBOX' ? t('folders.inbox') : folder;
  const summary = list.items.find((m) => m.id === selected);
  const inDrafts = role === '\\Drafts';
  const inTrash = role === '\\Trash';
  const inJunk = role === '\\Junk';
  const inArchive = role === '\\Archive';
  // Sent and Drafts list who a message is for, like other mail apps.
  const showRecipient = role === '\\Sent' || inDrafts;
  const delimiter = folders[0]?.delimiter ?? '/';

  const loadFolders = useCallback(() => {
    api.folders().then(setFolders, (e: Error) => toast('error', e.message));
    api.quota().then((r) => setQuota(r.quota), () => undefined);
  }, [toast]);

  const loadList = useCallback((f: string, p: number, q: string) => {
    view.current = { folder: f, page: p, query: q, scope: 'folder' };
    const seq = ++listSeq.current;
    setLoading(true);
    setListError('');
    setChecked(new Set());
    setTruncated(false);
    api
      .list(f, p, q)
      .then((r) => seq === listSeq.current && setList({ items: r.items, total: r.total }))
      .catch((e: Error) => seq === listSeq.current && setListError(e.message))
      .finally(() => seq === listSeq.current && setLoading(false));
  }, []);

  /** Search in every folder: one bounded result list, no paging. */
  const loadAll = useCallback((q: string) => {
    view.current = { folder: view.current.folder, page: 1, query: q, scope: 'all' };
    const seq = ++listSeq.current;
    setLoading(true);
    setListError('');
    setChecked(new Set());
    api
      .searchAll(q)
      .then((r) => {
        if (seq !== listSeq.current) return;
        setList({ items: r.items, total: r.total });
        setTruncated(r.truncated);
      })
      .catch((e: Error) => seq === listSeq.current && setListError(e.message))
      .finally(() => seq === listSeq.current && setLoading(false));
  }, []);

  // First load only; later loads are started by the user's actions.
  useEffect(() => {
    loadFolders();
    const seq = ++listSeq.current;
    api
      .list('INBOX', 1)
      .then((r) => seq === listSeq.current && setList({ items: r.items, total: r.total }))
      .catch((e: Error) => seq === listSeq.current && setListError(e.message))
      .finally(() => seq === listSeq.current && setLoading(false));
  }, [loadFolders]);

  // Another part of the app changed mail (draft saved, message sent): refresh counts and the list.
  useEffect(() => {
    if (!version) return;
    loadFolders();
    const { folder: f, page: p, query: q, scope: s } = view.current;
    if (s === 'all' && q) {
      loadAll(q);
      return;
    }
    const seq = ++listSeq.current;
    api.list(f, p, q).then((r) => seq === listSeq.current && setList({ items: r.items, total: r.total }), () => undefined);
  }, [version, loadFolders, loadAll]);

  // Phone layout: Escape closes the folder drawer.
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawer]);

  const closeMessage = () => {
    openSeq.current++;
    setSelected(null);
    setMsg(null);
    setMsgError('');
  };

  function openFolder(path: string) {
    setFolder(path);
    setPage(1);
    setSearch('');
    setQuery('');
    setScope('folder');
    setDrawer(false);
    closeMessage();
    loadList(path, 1, '');
  }

  function goToPage(p: number) {
    setPage(p);
    loadList(folder, p, query);
  }

  function runSearch(e: FormEvent) {
    e.preventDefault();
    const q = search.trim();
    setQuery(q);
    setPage(1);
    closeMessage();
    if (scope === 'all' && q) loadAll(q);
    else loadList(folder, 1, q);
  }

  function switchScope(s: 'folder' | 'all') {
    if (s === scope) return;
    setScope(s);
    setPage(1);
    closeMessage();
    if (s === 'all' && query) loadAll(query);
    else loadList(folder, 1, query);
  }

  function clearSearch() {
    setSearch('');
    setScope('folder');
    if (!query) return;
    setQuery('');
    setPage(1);
    loadList(folder, 1, '');
  }

  function refresh() {
    loadFolders();
    if (scope === 'all' && query) loadAll(query);
    else loadList(folder, page, query);
  }

  const patchItem = (id: string, change: Partial<MessageSummary>) =>
    setList((l) => ({ ...l, items: l.items.map((x) => (x.id === id ? { ...x, ...change } : x)) }));
  const bumpUnseen = (delta: number) =>
    setFolders((fs) => fs.map((f) => (f.path === folder ? { ...f, unseen: Math.max(0, f.unseen + delta) } : f)));

  function openMessage(m: MessageSummary) {
    const seq = ++openSeq.current;
    setSelected(m.id);
    setMsg(null);
    setMsgError('');
    api.get(m.id).then(
      (full) => {
        if (seq !== openSeq.current) return;
        setMsg(full);
        // The server marks a message read when its body is fetched.
        if (!m.seen) {
          patchItem(m.id, { seen: true });
          bumpUnseen(-1);
        }
      },
      (e: Error) => {
        if (seq !== openSeq.current) return;
        if (e instanceof ApiError && e.status === 409) {
          toast('info', t('toast.folderChanged'));
          closeMessage();
          loadList(folder, 1, query);
        } else setMsgError(e.message);
      },
    );
  }

  // ---- Selection (tick boxes) ----
  function toggleCheck(id: string, e?: MouseEvent) {
    setChecked((prev) => {
      const next = new Set(prev);
      const on = !next.has(id);
      // Shift-click selects everything between the last ticked message and this one.
      if (e?.shiftKey && lastChecked.current) {
        const ids = list.items.map((m) => m.id);
        const [a, b] = [ids.indexOf(lastChecked.current), ids.indexOf(id)].sort((x, y) => x - y);
        if (a >= 0 && b >= 0) ids.slice(a, b + 1).forEach((x) => (on ? next.add(x) : next.delete(x)));
      } else if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    lastChecked.current = id;
  }
  const allChecked = list.items.length > 0 && list.items.every((m) => checked.has(m.id));
  const toggleAll = () => setChecked(allChecked ? new Set() : new Set(list.items.map((m) => m.id)));

  // ---- Actions on one or many messages ----
  function undoMove(ids: string[], back: string) {
    api.bulk(ids, 'move', back).then(
      () => {
        ids.forEach((id) => origins.delete(id));
        toast('success', t('toast.restored', { count: ids.length }));
        loadFolders();
        loadList(view.current.folder, view.current.page, view.current.query);
      },
      (e: Error) => toast('error', e.message),
    );
  }

  async function runBulk(ids: string[], action: BulkAction, target?: string) {
    if (!ids.length) return;
    const n = ids.length;
    if (action === 'delete') {
      const ok = inTrash
        ? await confirm({
            title: t('confirmDelete.title', { count: n }),
            message: t('confirmDelete.message', { count: n }),
            confirmLabel: t('confirmDelete.confirm'),
            danger: true,
          })
        : await confirm({ title: t('confirmTrash.title', { count: n }), message: t('confirmTrash.message'), confirmLabel: t('confirmTrash.confirm') });
      if (!ok) return;
    }
    const from = folder;
    const flags: Partial<Record<BulkAction, Partial<MessageSummary>>> = { seen: { seen: true }, unseen: { seen: false }, flag: { flagged: true }, unflag: { flagged: false } };
    try {
      const res = await api.bulk(ids, action, target);
      setChecked(new Set());
      if (flags[action]) {
        setList((l) => ({ ...l, items: l.items.map((x) => (ids.includes(x.id) ? { ...x, ...flags[action] } : x)) }));
        loadFolders();
        if (n > 1) toast('success', t('toast.updated', { count: n }));
        return;
      }
      setList((l) => ({ items: l.items.filter((x) => !ids.includes(x.id)), total: Math.max(0, l.total - n) }));
      if (selected && ids.includes(selected)) closeMessage();
      loadFolders();
      if (!res.target) {
        toast('success', t('toast.deletedForGood', { count: n }));
        return;
      }
      if (action === 'delete') res.newIds.forEach((id) => origins.set(id, from));
      const dest = folders.find((f) => f.path === res.target);
      const destLabel = dest ? folderLabel(dest) : res.target;
      const done: Partial<Record<BulkAction, string>> = {
        delete: t('toast.movedToTrash', { count: n }),
        archive: t('toast.archived', { count: n }),
        junk: t('toast.movedToJunk', { count: n }),
        notjunk: t('toast.movedToInbox', { count: n }),
        move: t('toast.movedTo', { count: n, folder: destLabel }),
      };
      toast(
        'success',
        `${done[action]}${res.created ? ` ${t('toast.archiveCreated')}` : ''}`,
        res.newIds.length === n ? { label: t('toast.undo'), run: () => undoMove(res.newIds, from) } : undefined,
      );
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  /** Trash: move messages back where they came from (known for this session), or to the Inbox. */
  async function restore(ids: string[]) {
    const known = ids.map((id) => origins.get(id));
    const same = known.every((o) => o && o === known[0]) ? known[0] : undefined;
    const target = restoreTarget(folders, same);
    if (!target) return toast('error', t('toast.noInbox'));
    try {
      await api.bulk(ids, 'move', target.path);
      ids.forEach((id) => origins.delete(id));
      setChecked(new Set());
      setList((l) => ({ items: l.items.filter((x) => !ids.includes(x.id)), total: Math.max(0, l.total - ids.length) }));
      if (selected && ids.includes(selected)) closeMessage();
      loadFolders();
      toast('success', t('toast.restoredTo', { count: ids.length, folder: folderLabel(target) }), { label: t('toast.openFolder', { folder: folderLabel(target) }), run: () => openFolder(target.path) });
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  async function mark(change: { seen?: boolean; flagged?: boolean }) {
    if (!selected || !summary) return;
    const id = selected;
    const before = summary;
    patchItem(id, change);
    if (change.seen !== undefined && change.seen !== before.seen) bumpUnseen(change.seen ? -1 : 1);
    try {
      await api.flag(id, change);
    } catch (e) {
      patchItem(id, { seen: before.seen, flagged: before.flagged });
      if (change.seen !== undefined && change.seen !== before.seen) bumpUnseen(change.seen ? 1 : -1);
      toast('error', (e as Error).message);
    }
  }

  // ---- Compose from a message ----
  const quote = (m: MessageFull, header: string) => ({ header, html: quotedHtml(m), text: m.text });

  function reply(all: boolean) {
    if (!msg) return;
    const from = msg.from[0];
    const header = t('quote.replyHeader', { date: fullDate(msg.date), name: from ? formatAddr(from) : t('quote.someone') });
    const recipients = all ? replyAllRecipients(msg, email) : { to: from ? [from.address] : [], cc: [] };
    onCompose({ title: all ? t('actions.replyAll') : t('actions.reply'), to: recipients.to.join(', '), cc: recipients.cc.join(', '), subject: replySubject(msg.subject), quoted: quote(msg, header) });
  }

  function forward() {
    if (!msg) return;
    const header = [
      t('quote.forwardedMessage'),
      t('quote.from', { value: msg.from.map(formatAddr).join(', ') }),
      t('quote.date', { value: fullDate(msg.date) }),
      t('quote.subject', { value: msg.subject || t('common:noSubject') }),
      t('quote.to', { value: msg.to.map(formatAddr).join(', ') }),
      ...(msg.cc.length ? [t('quote.cc', { value: msg.cc.map(formatAddr).join(', ') })] : []),
    ].join('\n');
    const files = msg.attachments.filter((a) => !a.inline).length;
    onCompose({
      title: t('actions.forward'),
      subject: forwardSubject(msg.subject),
      quoted: quote(msg, header),
      note: files ? t('quote.attachmentsNote', { count: files }) : undefined,
    });
  }

  function continueDraft() {
    if (!msg) return;
    const addrs = (a?: { name: string; address: string }[]) => (a ?? []).map((x) => x.address).join(', ');
    onCompose({ title: t('actions.draft'), to: addrs(msg.to), cc: addrs(msg.cc), bcc: addrs(msg.bcc), subject: msg.subject, initialHtml: quotedHtml(msg), draftId: msg.id });
  }

  // ---- Folders ----
  async function createFolder(name: string, parent?: Folder) {
    const { path } = await api.createFolder(name, parent?.path);
    setDialog(null);
    if (parent) setCollapsed((c) => new Set([...c].filter((p) => p !== parent.path)));
    loadFolders();
    toast('success', t('toast.folderCreated', { name }), { label: t('toast.open'), run: () => openFolder(path) });
  }

  async function renameFolder(f: Folder, name: string) {
    const { path } = await api.renameFolder(f.path, name);
    setDialog(null);
    loadFolders();
    if (folder === f.path || folder.startsWith(f.path + f.delimiter)) openFolder(path + folder.slice(f.path.length));
    toast('success', t('toast.folderRenamed', { name }));
  }

  async function deleteFolder(f: Folder) {
    const ok = await confirm({
      title: t('deleteFolder.title', { name: folderLabel(f) }),
      message: f.total ? t('deleteFolder.message', { count: f.total }) : t('deleteFolder.messageEmpty'),
      confirmLabel: t('deleteFolder.confirm'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteFolder(f.path);
      if (folder === f.path) openFolder('INBOX');
      loadFolders();
      toast('success', t('toast.folderDeleted', { name: folderLabel(f) }));
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  const folderMenu = (f: Folder): MenuItem[] => [
    { label: t('folderMenu.newInside'), icon: Icon.folderPlus, onSelect: () => setDialog({ mode: 'create', parent: f }) },
    ...(isProtected(f) ? [] : [
      { label: t('common:rename'), icon: Icon.pen, onSelect: () => setDialog({ mode: 'rename', folder: f }) },
      { label: t('folderMenu.deleteFolder'), icon: Icon.trash, danger: true, onSelect: () => deleteFolder(f) },
    ]),
  ];

  // ---- Drag and drop: messages onto folders ----
  function onDragStart(e: DragEvent, m: MessageSummary) {
    const ids = checked.has(m.id) ? [...checked] : [m.id];
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
    e.dataTransfer.effectAllowed = 'move';
  }
  const canDrop = (f: Folder) => f.selectable && f.path !== folder;
  function onDrop(e: DragEvent, f: Folder) {
    e.preventDefault();
    setDropTarget(null);
    let ids: unknown;
    try {
      ids = JSON.parse(e.dataTransfer.getData(DRAG_TYPE) || '[]');
    } catch {
      return;
    }
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) return;
    if (f.specialUse === '\\Trash') runBulk(ids, 'delete');
    else runBulk(ids, 'move', f.path);
  }

  // Move menu: every other folder, indented like the sidebar.
  const moveItems = (): MenuItem[] =>
    folderRows(moveTargets(folders, folder)).map(({ folder: f, depth }) => ({ label: `${'\u2003'.repeat(depth)}${folderLabel(f)}`, icon: Icon[folderIcon(f)], value: f.path }));
  function moveTo(ids: string[], path?: string) {
    const f = folders.find((x) => x.path === path);
    if (!f) return;
    if (f.specialUse === '\\Trash') runBulk(ids, 'delete');
    else runBulk(ids, 'move', f.path);
  }

  const allMode = scope === 'all' && !!query;
  const first = list.total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const last = Math.min(page * PAGE_SIZE, list.total);
  const pages = allMode ? 1 : Math.max(1, Math.ceil(list.total / PAGE_SIZE));
  const nameOf = (path: string) => {
    const f = folders.find((x) => x.path === path);
    return f ? folderLabel(f) : path.split(delimiter).pop() || path;
  };
  const rows = folderRows(folders, collapsed);
  const selectedIds = [...checked];
  const anyUnread = list.items.some((m) => checked.has(m.id) && !m.seen);
  const anyUnstarred = list.items.some((m) => checked.has(m.id) && !m.flagged);
  const openIds = () => (selected ? [selected] : []);

  return (
    <main id="main" tabIndex={-1} className={`mail-view ${drawer ? 'drawer-open' : ''} ${selected ? 'has-message' : ''}`}>
      <aside className="folders" aria-label={t('folders.pane')} data-guide="folders">
        <div className="pane-head account">
          <span className="avatar small" style={{ '--h': avatarOf({ name: '', address: email }).hue } as CSSProperties} aria-hidden="true">
            {avatarOf({ name: '', address: email }).letter}
          </span>
          <span className="ellipsis grow" title={email}>{email}</span>
          <button type="button" className="icon-btn" aria-label={t('folderActions.new')} data-tip={t('folderActions.newTip')} onClick={() => setDialog({ mode: 'create' })}>{Icon.folderPlus}</button>
          <button type="button" className="icon-btn only-mobile" aria-label={t('folderActions.close')} onClick={() => setDrawer(false)}>{Icon.x}</button>
        </div>
        <ul className="folder-list">
          {rows.map(({ folder: f, depth, hasChildren, expanded }) => (
            <li key={f.path} className="folder-row" style={{ '--depth': depth } as CSSProperties}>
              {hasChildren ? (
                <button
                  type="button"
                  className="folder-toggle"
                  aria-expanded={expanded}
                  aria-label={expanded ? t('folderActions.hideInside', { name: folderLabel(f) }) : t('folderActions.showInside', { name: folderLabel(f) })}
                  onClick={() => setCollapsed((c) => { const n = new Set(c); if (expanded) n.add(f.path); else n.delete(f.path); return n; })}
                >
                  {expanded ? Icon.chevronDown : Icon.chevronRight}
                </button>
              ) : (
                <span className="folder-toggle" aria-hidden="true" />
              )}
              <button
                type="button"
                className={`folder ${f.path === folder ? 'active' : ''} ${f.unseen > 0 ? 'has-unread' : ''} ${dropTarget === f.path ? 'drop' : ''}`}
                aria-current={f.path === folder ? 'true' : undefined}
                disabled={!f.selectable}
                onClick={() => openFolder(f.path)}
                onDragOver={(e) => {
                  if (canDrop(f) && e.dataTransfer.types.includes(DRAG_TYPE)) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    setDropTarget(f.path);
                  }
                }}
                onDragLeave={() => setDropTarget((t) => (t === f.path ? null : t))}
                onDrop={(e) => onDrop(e, f)}
              >
                {Icon[folderIcon(f)]}
                <span className="folder-name ellipsis" dir="auto">{folderLabel(f)}</span>
                {f.unseen > 0 && <span className="count" aria-label={t('folders.unread', { count: f.unseen })}>{f.unseen}</span>}
              </button>
              {(!isProtected(f) || f.specialUse === '\\Inbox' || f.path.toUpperCase() === 'INBOX') && (
                <Menu compact align="end" label={t('folderMenu.optionsFor', { name: folderLabel(f) })} tip={t('folderMenu.options')} icon={Icon.moreVertical} items={folderMenu(f)} />
              )}
            </li>
          ))}
        </ul>
        {quota && (
          <div className="quota" aria-label={t('quota.storage')}>
            {quota.limit ? (
              <>
                <div className="quota-bar" role="meter" aria-label={t('quota.storageUsed')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((quota.used / quota.limit) * 100)}>
                  <span className={quota.used / quota.limit > 0.9 ? 'full' : ''} style={{ width: `${Math.max(1, Math.min(100, (quota.used / quota.limit) * 100))}%` }} />
                </div>
                <span className="muted small">
                  {quota.used / quota.limit > 0.9
                    ? t('quota.ofUsedAlmostFull', { used: formatBytes(quota.used), limit: formatBytes(quota.limit) })
                    : t('quota.ofUsed', { used: formatBytes(quota.used), limit: formatBytes(quota.limit) })}
                </span>
              </>
            ) : (
              <span className="muted small">{t('quota.usedOnly', { used: formatBytes(quota.used) })}</span>
            )}
          </div>
        )}
      </aside>
      {drawer && <div className="scrim" onClick={() => setDrawer(false)} />}

      <section className="list" aria-label={t('list.region', { folder: label })}>
        <div className="pane-head">
          <button type="button" className="icon-btn only-mobile" aria-label={t('folderActions.show')} onClick={() => setDrawer(true)}>{Icon.menu}</button>
          <form role="search" className="search" onSubmit={runSearch} data-guide="search">
            {Icon.search}
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={scope === 'all' ? t('search.allFolders') : t('search.inFolder', { folder: label })}
              aria-label={scope === 'all' ? t('search.allFolders') : t('search.inFolder', { folder: label })}
              title={t('search.syntax')}
              maxLength={200}
            />
            {(search || query) && <button type="button" className="icon-btn" aria-label={t('common:clearSearch')} onClick={clearSearch}>{Icon.x}</button>}
          </form>
          <button type="button" className="icon-btn" aria-label={t('list.refresh')} data-tip={t('list.refreshTip')} onClick={refresh}>{Icon.refresh}</button>
        </div>

        {query && (
          <div className="search-scope" role="radiogroup" aria-label={t('search.scope')}>
            <button type="button" className={scope === 'folder' ? 'active' : ''} aria-pressed={scope === 'folder'} onClick={() => switchScope('folder')}>{label}</button>
            <button type="button" className={scope === 'all' ? 'active' : ''} aria-pressed={scope === 'all'} onClick={() => switchScope('all')}>{t('search.all')}</button>
            {scope === 'all' && truncated && <span className="muted small">{t('search.truncated')}</span>}
          </div>
        )}

        {checked.size > 0 ? (
          <div className="bulk-bar" role="toolbar" aria-label={t('bulk.toolbar')}>
            <input type="checkbox" className="select-all" checked={allChecked} ref={(el) => { if (el) el.indeterminate = !allChecked; }} onChange={toggleAll} aria-label={t('list.selectAll')} />
            <span className="bulk-count">{t('bulk.selected', { count: checked.size })}</span>
            <span className="grow" />
            {inTrash && <IconAction icon={Icon.restore} label={t('actions.restore')} onClick={() => restore(selectedIds)} />}
            {inJunk && <IconAction icon={Icon.inbox} label={t('actions.notJunkLong')} onClick={() => runBulk(selectedIds, 'notjunk')} />}
            {!inDrafts && (anyUnread
              ? <IconAction icon={Icon.mailOpen} label={t('actions.markRead')} onClick={() => runBulk(selectedIds, 'seen')} />
              : <IconAction icon={Icon.mail} label={t('actions.markUnread')} onClick={() => runBulk(selectedIds, 'unseen')} />)}
            {!inDrafts && !inTrash && <IconAction icon={Icon.star} label={anyUnstarred ? t('actions.addStar') : t('actions.removeStar')} onClick={() => runBulk(selectedIds, anyUnstarred ? 'flag' : 'unflag')} />}
            {!inArchive && !inTrash && !inDrafts && <IconAction icon={Icon.archive} label={t('actions.archive')} onClick={() => runBulk(selectedIds, 'archive')} />}
            {!inJunk && !inTrash && !inDrafts && <IconAction icon={Icon.junk} label={t('actions.moveToJunk')} onClick={() => runBulk(selectedIds, 'junk')} />}
            <Menu compact align="end" label={t('actions.moveToFolder')} icon={Icon.move} items={moveItems} onPick={(it) => moveTo(selectedIds, it.value)} />
            <IconAction icon={Icon.trash} label={inTrash ? t('actions.deleteForGood') : t('common:delete')} onClick={() => runBulk(selectedIds, 'delete')} />
            <IconAction icon={Icon.x} label={t('bulk.clearSelection')} onClick={() => setChecked(new Set())} />
          </div>
        ) : (
          <div className="list-title">
            {list.items.length > 0 && (
              <input type="checkbox" className="select-all" checked={false} onChange={toggleAll} aria-label={t('list.selectAll')} data-tip={t('list.selectAllTip')} />
            )}
            <h1>{label}</h1>
            <span className="muted small">
              {query ? t('list.results', { count: list.total, query }) : t('list.messages', { count: list.total })}
            </span>
          </div>
        )}

        <div className="list-body" aria-busy={loading}>
          {listError && (
            <div className="notice error" role="alert">
              {Icon.alert}<span>{listError}</span>
              <button type="button" className="link" onClick={refresh}>{t('list.tryAgain')}</button>
            </div>
          )}
          {loading && !list.items.length && !listError && <Skeleton />}
          {list.items.length > 0 && (
            <ul className={`msg-list ${checked.size ? 'selecting' : ''}`}>
              {list.items.map((m) => {
                const person = showRecipient && m.to?.address ? m.to : m.from;
                const who = showRecipient
                  ? m.to?.address
                    ? m.toCount && m.toCount > 1
                      ? t('list.toPrefixMore', { name: displayName(m.to), count: m.toCount - 1 })
                      : t('list.toPrefix', { name: displayName(m.to) })
                    : t('list.noRecipient')
                  : displayName(m.from);
                const av = avatarOf(person);
                const isChecked = checked.has(m.id);
                return (
                  <li key={m.id} className={`msg-item ${isChecked ? 'checked' : ''} ${selected === m.id ? 'active' : ''} ${m.seen ? '' : 'unread'}`}>
                    <label className="msg-check">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => undefined}
                        onClick={(e) => toggleCheck(m.id, e)}
                        aria-label={showRecipient
                          ? t('list.selectMessageTo', { name: displayName(person), subject: m.subject || t('common:noSubject') })
                          : t('list.selectMessageFrom', { name: displayName(person), subject: m.subject || t('common:noSubject') })}
                      />
                      <span className="avatar" style={{ '--h': av.hue } as CSSProperties} aria-hidden="true">{av.letter}</span>
                    </label>
                    <button
                      type="button"
                      className="msg-row"
                      aria-current={selected === m.id ? 'true' : undefined}
                      draggable
                      onDragStart={(e) => onDragStart(e, m)}
                      onClick={() => openMessage(m)}
                    >
                      <span className="msg-main">
                        <span className="msg-line">
                          <span className="msg-from ellipsis" dir="auto">{who}</span>
                          <time className="msg-date" dateTime={m.date ?? undefined}>{shortDate(m.date)}</time>
                        </span>
                        <span className="msg-line">
                          <span className="msg-subject ellipsis" dir="auto">{m.subject || t('common:noSubject')}</span>
                          <span className="msg-icons">
                            {allMode && m.folder && <span className="msg-folder" title={m.folder}>{nameOf(m.folder)}</span>}
                            {m.hasAttachment && <span title={t('list.hasAttachments')}>{Icon.paperclip}</span>}
                            {m.flagged && <span className="flagged" title={t('list.starred')}>{Icon.star}</span>}
                          </span>
                        </span>
                      </span>
                      {!m.seen && <span className="sr-only">{t('list.unread')}</span>}
                    </button>
                    <span className="row-actions-hover">
                      {!inArchive && !inTrash && !inDrafts && <IconAction icon={Icon.archive} label={t('actions.archive')} onClick={() => runBulk([m.id], 'archive')} />}
                      <IconAction icon={Icon.trash} label={inTrash ? t('actions.deleteForGood') : t('common:delete')} onClick={() => runBulk([m.id], 'delete')} />
                      {!inDrafts && (m.seen
                        ? <IconAction icon={Icon.mail} label={t('actions.markUnread')} onClick={() => runBulk([m.id], 'unseen')} />
                        : <IconAction icon={Icon.mailOpen} label={t('actions.markRead')} onClick={() => runBulk([m.id], 'seen')} />)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {!loading && !listError && !list.items.length && (
            <div className="empty">
              {query ? Icon.search : Icon.inbox}
              <strong>{query ? t('list.emptySearch') : t('list.empty')}</strong>
              {query && <button type="button" className="link" onClick={clearSearch}>{t('common:clearSearch')}</button>}
            </div>
          )}
        </div>

        <footer className="pager" aria-label={t('common:pages')}>
          <button type="button" className="icon-btn" aria-label={t('common:firstPage')} disabled={page <= 1 || loading} onClick={() => goToPage(1)}>{Icon.chevronsLeft}</button>
          <button type="button" className="icon-btn" aria-label={t('common:previousPage')} disabled={page <= 1 || loading} onClick={() => goToPage(page - 1)}>{Icon.chevronLeft}</button>
          <span>{allMode ? t('pager.found', { count: list.total }) : list.total ? t('pager.range', { first, last, total: list.total }) : t('pager.noMessages')}</span>
          <button type="button" className="icon-btn" aria-label={t('common:nextPage')} disabled={page >= pages || loading} onClick={() => goToPage(page + 1)}>{Icon.chevronRight}</button>
          <button type="button" className="icon-btn" aria-label={t('common:lastPage')} disabled={page >= pages || loading} onClick={() => goToPage(pages)}>{Icon.chevronsRight}</button>
        </footer>
      </section>

      <section className="reader" aria-label={t('reader.region')}>
        <div className="pane-head toolbar" role="toolbar" aria-label={t('reader.toolbar')} data-guide="toolbar">
          <button type="button" className="icon-btn only-mobile" aria-label={t('reader.backToList')} onClick={closeMessage}>{Icon.back}</button>
          {inTrash && (
            <>
              <ToolButton icon={Icon.restore} label={t('actions.restore')} tip={t('tips.restore')} disabled={!selected} onClick={() => restore(openIds())} />
              <span className="tool-sep" />
            </>
          )}
          {inDrafts ? (
            <ToolButton icon={Icon.pen} label={t('actions.continueWriting')} tip={t('tips.continueWriting')} disabled={!msg} onClick={continueDraft} />
          ) : (
            <>
              <ToolButton icon={Icon.reply} label={t('actions.reply')} tip={t('tips.reply')} disabled={!msg} onClick={() => reply(false)} />
              <ToolButton icon={Icon.replyAll} label={t('actions.replyAll')} tip={t('tips.replyAll')} disabled={!msg} onClick={() => reply(true)} />
              <ToolButton icon={Icon.forward} label={t('actions.forward')} tip={t('tips.forward')} disabled={!msg} onClick={forward} />
            </>
          )}
          <span className="tool-sep" />
          {!inArchive && !inTrash && !inDrafts && <ToolButton icon={Icon.archive} label={t('actions.archive')} tip={t('tips.archive')} disabled={!selected} onClick={() => runBulk(openIds(), 'archive')} />}
          {inJunk
            ? <ToolButton icon={Icon.inbox} label={t('actions.notJunk')} tip={t('tips.notJunk')} disabled={!selected} onClick={() => runBulk(openIds(), 'notjunk')} />
            : !inTrash && !inDrafts && <ToolButton icon={Icon.junk} label={t('actions.junk')} tip={t('tips.junk')} disabled={!selected} onClick={() => runBulk(openIds(), 'junk')} />}
          <ToolButton icon={Icon.trash} label={inTrash ? t('actions.deleteForGood') : t('common:delete')} tip={inTrash ? t('tips.deleteForGood') : t('tips.delete')} disabled={!selected} onClick={() => runBulk(openIds(), 'delete')} />
          <Menu label={t('actions.move')} icon={Icon.move} tip={t('tips.move')} disabled={!selected} items={moveItems} onPick={(it) => moveTo(openIds(), it.value)} />
          <Menu
            label={t('actions.mark')}
            icon={Icon.tag}
            tip={t('tips.mark')}
            disabled={!summary}
            items={[
              summary?.seen
                ? { label: t('actions.markUnread'), icon: Icon.mail, onSelect: () => mark({ seen: false }) }
                : { label: t('actions.markRead'), icon: Icon.mailOpen, onSelect: () => mark({ seen: true }) },
              summary?.flagged
                ? { label: t('actions.removeStar'), icon: Icon.star, onSelect: () => mark({ flagged: false }) }
                : { label: t('actions.addStar'), icon: Icon.star, onSelect: () => mark({ flagged: true }) },
            ]}
          />
          {msg ? (
            <a className="tool-btn" href={api.rawMessageUrl(msg.id)} download data-tip={t('tips.download')}>
              {Icon.download}
              <span className="tool-label">{t('actions.download')}</span>
            </a>
          ) : (
            <ToolButton icon={Icon.download} label={t('actions.download')} tip={t('tips.download')} disabled onClick={() => {}} />
          )}
        </div>

        <div className="reader-body">
          {msgError ? (
            <div className="notice error" role="alert">{Icon.alert}<span>{msgError}</span></div>
          ) : msg && summary ? (
            <MessageView msg={msg} flagged={summary.flagged} onToggleFlag={() => mark({ flagged: !summary.flagged })} />
          ) : selected ? (
            <div className="reader-empty"><span className="muted">{t('reader.loading')}</span></div>
          ) : (
            <div className="reader-empty">
              <Logo size={160} className="watermark" />
              <span className="muted">{t('reader.selectPrompt')}</span>
              <span className="muted small">{t('reader.tip')}</span>
            </div>
          )}
        </div>
      </section>

      {dialog?.mode === 'create' && (
        <FolderDialog
          title={dialog.parent ? t('folderDialog.newInside', { name: folderLabel(dialog.parent) }) : t('folderActions.new')}
          hint={t('folderDialog.hint')}
          confirmLabel={t('folderDialog.create')}
          delimiter={delimiter}
          onSubmit={(name) => createFolder(name, dialog.parent)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.mode === 'rename' && (
        <FolderDialog
          title={t('folderDialog.renameTitle', { name: folderLabel(dialog.folder) })}
          initial={dialog.folder.name}
          confirmLabel={t('common:rename')}
          delimiter={delimiter}
          onSubmit={(name) => renameFolder(dialog.folder, name)}
          onClose={() => setDialog(null)}
        />
      )}
    </main>
  );
}

function ToolButton({ icon, label, tip, disabled, onClick }: { icon: ReactNode; label: string; tip?: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="tool-btn" disabled={disabled} onClick={onClick} data-tip={tip ?? label}>
      {icon}
      <span className="tool-label">{label}</span>
    </button>
  );
}

function IconAction({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return <button type="button" className="icon-btn" aria-label={label} onClick={onClick}>{icon}</button>;
}

function Skeleton() {
  return (
    <ul className="msg-list" aria-hidden="true">
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i} className="msg-item skeleton-row">
          <span className="msg-check"><span className="avatar skeleton" /></span>
          <span className="msg-row">
            <span className="msg-main">
              <span className="skeleton" style={{ width: '45%' }} />
              <span className="skeleton" style={{ width: '80%' }} />
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

