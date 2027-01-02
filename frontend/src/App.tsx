import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode, RefObject } from 'react'
import { matchRoutes, useBlocker, useLocation, useNavigate } from 'react-router'
import { Dialog } from '@base-ui/react/dialog'
import {
  Archive, ArrowDownToLine, ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight, Eye,
  Command, FilePlus2, FileText, FolderOpen, Hash, ImagePlus, LayoutGrid, ListFilter, LogOut,
  History, List, Menu, Minus, Monitor, PanelLeftClose, Plus, Search, Settings2,
  Tag, TextQuote, Trash2, Upload, X,
} from 'lucide-react'
import { Button } from './components/ui/button'
import { TagInput } from './components/TagInput'
import LifePage from './components/LifePage'
import MobilePreview from './components/MobilePreview'
import { api } from './lib/api'
import type { Book, Chapter, Note, WorkspaceBackup } from './lib/api'
import './App.css'
import './BookCreatePage.css'

const ChapterEditor = lazy(() => import('./components/EditorPage'))
type Page = 'login' | 'timeline' | 'life' | 'notes' | 'note' | 'books' | 'book-create' | 'book' | 'book-read' | 'chapter' | 'chapter-read' | 'search' | 'tags' | 'settings'
type AppDialogState = {
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  onConfirm: () => void
  discardLabel?: string
  onDiscard?: () => void
}
type BookCreateInput = { title: string; description: string; tags: string[]; coverFile: File | null }
type ChapterDraft = { bookId: string; chapter: Chapter }
type LandingPage = 'timeline' | 'notes' | 'life'
const htmlText = (value: string) => value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const hasChapterContent = (value: string) => {
  const document = new DOMParser().parseFromString(value, 'text/html')
  return Boolean(document.body.textContent?.trim() || document.body.querySelector('img[src]'))
}
const noteExcerpt = (note: Note) => note.title.trim() || note.body.trim().slice(0, 100) || '空白笔记'
const chapterExcerpt = (chapter: Chapter) => htmlText(chapter.body).slice(0, 120) || '空白章节'
function chapterSubtreeIds(chapters: Chapter[], rootId: string) {
  const ids = new Set([rootId])
  let changed = true
  while (changed) {
    changed = false
    for (const chapter of chapters) {
      if (chapter.parentId && ids.has(chapter.parentId) && !ids.has(chapter.id)) {
        ids.add(chapter.id)
        changed = true
      }
    }
  }
  return ids
}
function flattenChapterTree(chapters: Chapter[]) {
  const ordered: { chapter: Chapter; depth: number }[] = []
  const visit = (parentId: string | null, depth: number) => {
    for (const chapter of chapters.filter((item) => item.parentId === parentId)) {
      ordered.push({ chapter, depth })
      visit(chapter.id, depth + 1)
    }
  }
  visit(null, 0)
  return ordered
}
const readingProgressKey = (bookId: string) => 'zhijian:reading-progress:' + bookId
const emptyNoteDraft: Note = { id: 'new', title: '', body: '', tags: [], updatedAt: '刚刚', updatedAtISO: new Date().toISOString() }

const routeConfig = [
  { path: '/', handle: { page: 'timeline' as Page } },
  { path: '/timeline', handle: { page: 'timeline' as Page } },
  { path: '/life', handle: { page: 'life' as Page } },
  { path: '/login', handle: { page: 'login' as Page } },
  { path: '/notes', handle: { page: 'notes' as Page } },
  { path: '/notes/:noteId', handle: { page: 'note' as Page } },
  { path: '/books', handle: { page: 'books' as Page } },
  { path: '/books/new', handle: { page: 'book-create' as Page } },
  { path: '/books/:bookId/read', handle: { page: 'book-read' as Page } },
  { path: '/books/:bookId/chapters/:chapterId/read', handle: { page: 'chapter-read' as Page } },
  { path: '/books/:bookId/chapters/:chapterId', handle: { page: 'chapter' as Page } },
  { path: '/books/:bookId', handle: { page: 'book' as Page } },
  { path: '/search', handle: { page: 'search' as Page } },
  { path: '/tags', handle: { page: 'tags' as Page } },
  { path: '/settings', handle: { page: 'settings' as Page } },
]

function routeFromPath(pathname: string) {
  const match = matchRoutes(routeConfig, pathname)?.at(-1)
  const handle = match?.route.handle as { page: Page } | undefined
  const params = match?.params as Record<string, string | undefined> | undefined
  return { matched: Boolean(handle), page: handle?.page ?? 'timeline', noteId: params?.noteId, bookId: params?.bookId, chapterId: params?.chapterId }
}

function returnPathFromState(state: unknown) {
  if (!state || typeof state !== 'object' || !('from' in state) || typeof state.from !== 'string') return '/timeline'
  const path = state.from
  if (!path.startsWith('/') || path.startsWith('//') || !routeFromPath(path.split(/[?#]/, 1)[0]).matched || path.startsWith('/login')) return '/timeline'
  return path
}

function App() {
  const [authStatus, setAuthStatus] = useState<'checking' | 'signed-out' | 'signed-in'>('checking')
  const [accountName, setAccountName] = useState('')
  const [loginLoading, setLoginLoading] = useState(false)
  const [loginError, setLoginError] = useState('')
  const [notes, setNotes] = useState<Note[]>([])
  const [noteDraft, setNoteDraft] = useState<Note | null>(null)
  const [noteDirty, setNoteDirty] = useState(false)
  const [books, setBooks] = useState<Book[]>([])
  const [noteTotal, setNoteTotal] = useState(0)
  const [bookTotal, setBookTotal] = useState(0)
  const [chapterTotal, setChapterTotal] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const loadedChapterBooks = useRef(new Set<string>())
  const [chapterDraft, setChapterDraft] = useState<ChapterDraft | null>(null)
  const [bookCreateLoading, setBookCreateLoading] = useState(false)
  const [workspaceStatus, setWorkspaceStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [workspaceError, setWorkspaceError] = useState('')
  const [actionError, setActionError] = useState('')
  const [query, setQuery] = useState('')
  const [commandOpen, setCommandOpen] = useState(false)
  const [mobileCreateOpen, setMobileCreateOpen] = useState(false)
  const [lifeComposerOpen, setLifeComposerOpen] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 700px)').matches)
  const [darkMode, setDarkMode] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  const [settingsTab, setSettingsTab] = useState<'general' | 'transfer'>('general')
  const [compactMode, setCompactMode] = useState(() => localStorage.getItem('zhijian:compactMode') === 'true')
  const [landingPage, setLandingPage] = useState<LandingPage>(() => {
    const stored = localStorage.getItem('zhijian:landingPage')
    return stored === 'notes' || stored === 'life' ? stored : 'timeline'
  })
  const [lastBackupAt, setLastBackupAt] = useState(() => localStorage.getItem('zhijian:lastBackupAt') || '')
  const [toast, setToast] = useState('')
  const [importError, setImportError] = useState('')
  const [pendingImport, setPendingImport] = useState<Pick<WorkspaceBackup, 'notes' | 'books' | 'lifeRecords'> | null>(null)
  const [importing, setImporting] = useState(false)
  const [dialog, setDialog] = useState<AppDialogState | null>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const toastTimer = useRef<number | undefined>(undefined)
  const noteDirtyRef = useRef(false)
  const location = useLocation()
  const routerNavigate = useNavigate()
  const blocker = useBlocker(useCallback(() => noteDirtyRef.current, []))
  const markNoteDirty = (dirty: boolean) => {
    noteDirtyRef.current = dirty
    setNoteDirty(dirty)
  }

  useEffect(() => {
    if (!mobileCreateOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileCreateOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [mobileCreateOpen])

  useEffect(() => {
    const media = window.matchMedia('(max-width: 700px)')
    const updateViewport = () => setIsMobile(media.matches)
    media.addEventListener('change', updateViewport)
    return () => media.removeEventListener('change', updateViewport)
  }, [])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const updateTheme = () => setDarkMode(media.matches)
    media.addEventListener('change', updateTheme)
    return () => media.removeEventListener('change', updateTheme)
  }, [])

  useEffect(() => { localStorage.setItem('zhijian:compactMode', String(compactMode)) }, [compactMode])
  useEffect(() => { localStorage.setItem('zhijian:landingPage', landingPage) }, [landingPage])

  const route = routeFromPath(location.pathname)
  const page = route.page
  const routeBookId = route.bookId
  const note = route.noteId === 'new' ? noteDraft ?? emptyNoteDraft : notes.find((item) => item.id === route.noteId)
  const book = books.find((item) => item.id === route.bookId)
  const chapter = route.chapterId === 'new' && chapterDraft && chapterDraft.bookId === route.bookId
    ? chapterDraft.chapter
    : book?.chapters.find((item) => item.id === route.chapterId)
  const titles: Partial<Record<Page, string>> = { timeline: '时间线', life: '生活记录', notes: '我的笔记', books: '知识书架', 'book-create': '新建知识书', search: '搜索', tags: '标签', settings: '设置与迁移' }
  const title = page === 'note' ? '笔记' : page === 'book' || page === 'book-read' ? book?.title || '知识书' : page === 'chapter' || page === 'chapter-read' ? chapter?.title || '章节' : titles[page] || '知笺'

  useEffect(() => {
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!noteDirtyRef.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [])

  useEffect(() => {
    if (!book || !chapter || !(page === 'chapter-read' || (page === 'chapter' && isMobile))) return
    localStorage.setItem(readingProgressKey(book.id), chapter.id)
  }, [book, chapter, page, isMobile])

  const loadWorkspace = useCallback(async () => {
    try {
      const data = await api.loadWorkspace()
      setNotes(data.notes)
      setBooks(data.books)
      loadedChapterBooks.current = new Set(data.books.map((item) => item.id))
      setNoteTotal(data.noteTotal)
      setBookTotal(data.bookTotal)
      setChapterTotal(data.chapterTotal)
      setWorkspaceError('')
      setWorkspaceStatus('ready')
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : '无法连接知笺服务')
      setWorkspaceStatus('error')
    }
  }, [])
  useEffect(() => {
    if (!routeBookId || loadedChapterBooks.current.has(routeBookId)) return
    loadedChapterBooks.current.add(routeBookId)
    void api.listChapters(routeBookId).then((chapters) => setBooks((current) => current.map((item) => item.id === routeBookId ? { ...item, chapters } : item))).catch((error) => {
      loadedChapterBooks.current.delete(routeBookId)
      setActionError(error instanceof Error ? error.message : '无法加载章节')
    })
  }, [routeBookId])
  const loadMore = async (kind: 'notes' | 'books') => {
    if (loadingMore) return
    setLoadingMore(true)
    setActionError('')
    try {
      if (kind === 'notes') {
        const page = await api.listNotesPage(notes.length)
        setNotes((current) => [...current, ...page.items])
        setNoteTotal(page.total)
      } else {
        const page = await api.listBooksPage(books.length)
        const detailed = await Promise.all(page.items.map(async (item) => ({ ...item, chapters: await api.listChapters(item.id) })))
        setBooks((current) => [...current, ...detailed])
        setBookTotal(page.total)
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '加载更多内容失败')
    } finally {
      setLoadingMore(false)
    }
  }
  const loadMoreSearch = async () => {
    if (loadingMore) return
    setLoadingMore(true)
    try {
      const [notePage, bookPage] = await Promise.all([
        notes.length < noteTotal ? api.listNotesPage(notes.length) : Promise.resolve(null),
        books.length < bookTotal ? api.listBooksPage(books.length) : Promise.resolve(null),
      ])
      if (notePage) { setNotes((current) => [...current, ...notePage.items]); setNoteTotal(notePage.total) }
      if (bookPage) {
        const detailed = await Promise.all(bookPage.items.map(async (item) => ({ ...item, chapters: await api.listChapters(item.id) })))
        setBooks((current) => [...current, ...detailed])
        setBookTotal(bookPage.total)
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '搜索更多内容失败')
    } finally {
      setLoadingMore(false)
    }
  }
  useEffect(() => {
    if (location.pathname === '/mobile-preview') return
    let active = true
    void api.session().then(({ authenticated, username }) => {
      if (!active) return
      if (!authenticated) {
        setAuthStatus('signed-out')
        return
      }
      setAccountName(username || '')
      setAuthStatus('signed-in')
      setWorkspaceStatus('loading')
      void loadWorkspace()
    }).catch(() => { if (active) setAuthStatus('signed-out') })
    return () => { active = false }
  }, [loadWorkspace, location.pathname])

  const submitLogin = async (username: string, password: string) => {
    if (loginLoading) return
    setLoginLoading(true)
    setLoginError('')
    try {
      const session = await api.login(username, password)
      setAccountName(session.username)
      setAuthStatus('signed-in')
      setWorkspaceStatus('loading')
      navigate(returnPathFromState(location.state), true)
      await loadWorkspace()
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : '登录失败，请重试')
    } finally {
      setLoginLoading(false)
    }
  }

  const signOut = async () => {
    if (noteDirty) {
      setActionError('请先保存当前笔记，再退出登录。')
      return
    }
    await api.logout().catch(() => undefined)
    setAuthStatus('signed-out')
    setWorkspaceStatus('idle')
    navigate('/login', true)
  }

  useEffect(() => { document.documentElement.classList.toggle('dark', darkMode) }, [darkMode])
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setCommandOpen((open) => !open) }
      if (event.key === 'Escape') setCommandOpen(false)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  const searchedNotes = useMemo(() => {
    const value = query.toLowerCase().trim()
    return notes.filter((item) => !value || (item.title + ' ' + item.body + ' ' + item.tags.join(' ')).toLowerCase().includes(value))
  }, [notes, query])
  const searchedBooks = useMemo(() => {
    const value = query.toLowerCase().trim()
    return books.filter((item) => !value || (item.title + ' ' + item.description + ' ' + item.tags.join(' ')).toLowerCase().includes(value))
  }, [books, query])
  const searchedChapters = useMemo(() => {
    const value = query.toLowerCase().trim()
    return books.flatMap((item) => item.chapters.map((entry) => ({ book: item, chapter: entry }))).filter(({ book: parent, chapter: entry }) => !value || (parent.title + ' ' + entry.title + ' ' + htmlText(entry.body) + ' ' + entry.tags.join(' ')).toLowerCase().includes(value))
  }, [books, query])
  const allTags = Array.from(new Set([...notes.flatMap((item) => item.tags), ...books.flatMap((item) => [...item.tags, ...item.chapters.flatMap((entry) => entry.tags)])]))
  const notify = (message: string) => { setToast(message); window.clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(''), 2400) }
  const navigate = (nextPath: string, replace = false) => {
    routerNavigate(nextPath, { replace })
    setMobileNavOpen(false)
    setCommandOpen(false)
  }
  useEffect(() => {
    if (location.pathname === '/mobile-preview') return
    if (authStatus === 'checking') return
    if (!route.matched) {
      routerNavigate(authStatus === 'signed-in' ? '/timeline' : '/login', { replace: true })
      return
    }
    if (authStatus === 'signed-out' && page !== 'login') {
      routerNavigate('/login', { replace: true, state: { from: location.pathname + location.search + location.hash } })
      return
    }
    if (authStatus === 'signed-in' && page === 'login') {
      routerNavigate('/timeline', { replace: true })
      return
    }
    if (authStatus === 'signed-in' && workspaceStatus === 'ready') {
      if (location.pathname === '/' && landingPage !== 'timeline') routerNavigate('/' + landingPage, { replace: true })
      else if (page === 'note' && route.noteId !== 'new' && !note) routerNavigate('/notes', { replace: true })
      else if ((page === 'book' || page === 'book-read' || page === 'chapter' || page === 'chapter-read') && !book) routerNavigate('/books', { replace: true })
      else if ((page === 'chapter' || page === 'chapter-read') && book && !chapter) routerNavigate('/books/' + encodeURIComponent(book.id), { replace: true })
      else if (page === 'book-read' && book) {
        const ordered = flattenChapterTree(book.chapters)
        const savedId = localStorage.getItem(readingProgressKey(book.id))
        const target = ordered.find(({ chapter: item }) => item.id === savedId)?.chapter || ordered[0]?.chapter
        routerNavigate(target ? '/books/' + encodeURIComponent(book.id) + '/chapters/' + encodeURIComponent(target.id) + '/read' : '/books/' + encodeURIComponent(book.id), { replace: true })
      }
    }
  }, [authStatus, route.matched, route.noteId, route.chapterId, page, location.pathname, location.search, location.hash, note, noteDraft, book, chapter, workspaceStatus, routerNavigate, isMobile, landingPage])
  const go = (next: Page) => {
    const pathByPage: Partial<Record<Page, string>> = { login: '/login', timeline: '/timeline', notes: '/notes', books: '/books', search: '/search', tags: '/tags', settings: '/settings' }
    if (next === 'note') return notes[0] ? openNote(notes[0]) : navigate('/notes')
    if (next === 'book') return books[0] ? openBook(books[0]) : navigate('/books')
    if (next === 'chapter') {
      const firstBook = books[0]
      const firstChapter = firstBook?.chapters[0]
      return firstBook && firstChapter ? openChapter(firstBook, firstChapter) : navigate('/books')
    }
    navigate(pathByPage[next] || '/timeline')
  }
  const openNote = (item: Note) => navigate('/notes/' + encodeURIComponent(item.id))
  const openBook = (item: Book) => navigate('/books/' + encodeURIComponent(item.id))
  const readBook = (item: Book) => {
    const ordered = flattenChapterTree(item.chapters)
    const savedId = localStorage.getItem(readingProgressKey(item.id))
    const target = ordered.find(({ chapter: entry }) => entry.id === savedId)?.chapter || ordered[0]?.chapter
    if (target) readChapter(item, target)
  }
  const openChapter = (parent: Book, item: Chapter) => navigate('/books/' + encodeURIComponent(parent.id) + '/chapters/' + encodeURIComponent(item.id))
  const readChapter = (parent: Book, item: Chapter) => navigate('/books/' + encodeURIComponent(parent.id) + '/chapters/' + encodeURIComponent(item.id) + '/read')
  const createNote = () => {
    setActionError('')
    if (!noteDirtyRef.current) setNoteDraft({ id: 'new', title: '', body: '', tags: [], updatedAt: '刚刚', updatedAtISO: new Date().toISOString() })
    navigate('/notes/new')
  }
  const createBook = () => {
    setActionError('')
    navigate('/books/new')
  }
  const submitBookCreate = async (draft: BookCreateInput) => {
    if (bookCreateLoading) return
    setBookCreateLoading(true)
    setActionError('')
    let uploadedCover = ''
    try {
      if (draft.coverFile) uploadedCover = (await api.uploadCover(draft.coverFile)).url
      const item = await api.createBook({
        title: draft.title,
        description: draft.description,
        tags: draft.tags,
        cover: uploadedCover || 'sage',
      })
      setBooks((current) => [item, ...current])
      setBookTotal((current) => current + 1)
      notify('书籍已创建')
      navigate('/books/' + encodeURIComponent(item.id))
    } catch (error) {
      if (uploadedCover) await api.deleteCover(uploadedCover).catch(() => undefined)
      setActionError(error instanceof Error ? error.message : '创建书籍失败')
    } finally {
      setBookCreateLoading(false)
    }
  }
  const createChapter = (parentId: string | null = null) => {
    if (!book) return
    setActionError('')
    const draft = chapterDraft?.bookId === book.id ? { ...chapterDraft.chapter, parentId } : {
      id: 'new',
      parentId,
      title: '第 ' + (book.chapters.length + 1) + ' 章',
      body: '<p></p>',
      tags: [],
      updatedAt: '刚刚',
      updatedAtISO: new Date().toISOString(),
    }
    setChapterDraft({ bookId: book.id, chapter: draft })
    navigate('/books/' + encodeURIComponent(book.id) + '/chapters/new')
  }
  const updateNote = (id: string, changes: Partial<Note>) => {
    markNoteDirty(true)
    if (id === 'new') {
      setNoteDraft((current) => ({ ...(current ?? { id: 'new', title: '', body: '', tags: [], updatedAt: '刚刚', updatedAtISO: new Date().toISOString() }), ...changes, updatedAt: '刚刚', updatedAtISO: new Date().toISOString() }))
      return
    }
    setNotes((current) => current.map((item) => item.id === id ? { ...item, ...changes, updatedAt: '刚刚', updatedAtISO: new Date().toISOString() } : item))
  }
  const updateBook = (id: string, changes: Partial<Book>) => setBooks((current) => current.map((item) => item.id === id ? { ...item, ...changes, updatedAt: '刚刚' } : item))
  const updateChapter = (parentId: string, id: string, changes: Partial<Chapter>) => {
    if (id === 'new') {
      setChapterDraft((current) => current?.bookId === parentId ? { ...current, chapter: { ...current.chapter, ...changes, updatedAt: '刚刚' } } : current)
      return
    }
    setBooks((current) => current.map((parent) => parent.id === parentId ? { ...parent, updatedAt: '刚刚', chapters: parent.chapters.map((item) => item.id === id ? { ...item, ...changes, updatedAt: '刚刚' } : item) } : parent))
  }

  const saveNote = async (id: string, onSaved?: () => void) => {
    const draft = id === 'new' ? noteDraft : notes.find((item) => item.id === id)
    if (!draft) return
    setActionError('')
    if (!draft.body.trim()) {
      setActionError('笔记正文不能为空，输入内容后再保存。')
      return
    }
    try {
      const saved = id === 'new' ? await api.createNote(draft) : await api.updateNote(draft)
      if (id === 'new') {
        setNotes((current) => [saved, ...current])
        setNoteTotal((current) => current + 1)
        setNoteDraft(null)
      } else {
        setNotes((current) => current.map((item) => item.id === id ? saved : item))
      }
      markNoteDirty(false)
      notify('笔记已保存')
      if (onSaved) onSaved()
      else if (blocker.state === 'blocked') blocker.proceed()
      else navigate('/notes')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '保存笔记失败')
    }
  }

  const deleteNote = async (id: string) => {
    setActionError('')
    try {
      await api.deleteNote(id)
      setNotes((current) => current.filter((item) => item.id !== id))
      setNoteTotal((current) => Math.max(0, current - 1))
      markNoteDirty(false)
      navigate('/notes')
      notify('笔记已删除')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '删除笔记失败')
    }
  }

  const deleteBook = async (id: string) => {
    setActionError('')
    try {
      await api.deleteBook(id)
      const deleted = books.find((item) => item.id === id)
      setBooks((current) => current.filter((item) => item.id !== id))
      setBookTotal((current) => Math.max(0, current - 1))
      if (deleted) setChapterTotal((current) => Math.max(0, current - deleted.chapters.length))
      navigate('/books')
      notify('书籍已删除')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '删除书籍失败')
    }
  }

  const confirmDeleteNote = (id: string) => {
    setDialog({
      title: id === 'new' ? '放弃这条未保存的笔记？' : '删除这条笔记？',
      description: id === 'new' ? '当前内容尚未保存。' : '删除后无法恢复。',
      confirmLabel: id === 'new' ? '放弃笔记' : '删除笔记',
      destructive: true,
      onConfirm: () => {
        if (id === 'new') {
          setNoteDraft(null)
          markNoteDirty(false)
          navigate('/notes')
        } else {
          void deleteNote(id)
        }
      },
    })
  }

  const confirmDeleteBook = (item: Book) => {
    setDialog({
      title: '删除《' + item.title + '》？',
      description: '这本书和其中的 ' + item.chapters.length + ' 个章节都会被删除，无法恢复。',
      confirmLabel: '删除书籍',
      destructive: true,
      onConfirm: () => { void deleteBook(item.id) },
    })
  }

  const deleteChapter = async (bookId: string, chapterId: string) => {
    setActionError('')
    try {
      if (chapterId !== 'new') await api.deleteChapter(bookId, chapterId)
      const currentBook = books.find((item) => item.id === bookId)
      const removedIds = currentBook ? chapterSubtreeIds(currentBook.chapters, chapterId) : new Set<string>()
      if (chapterId !== 'new') setChapterTotal((count) => Math.max(0, count - removedIds.size))
      setBooks((current) => current.map((item) => {
        if (item.id !== bookId) return item
        const chapters = item.chapters.filter((entry) => !removedIds.has(entry.id))
        return { ...item, chapters, chapterCount: chapters.length }
      }))
      if (chapterId === 'new') setChapterDraft(null)
      navigate('/books/' + encodeURIComponent(bookId))
      notify(chapterId === 'new' ? '章节草稿已放弃' : '章节已删除')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '删除章节失败')
    }
  }

  const confirmDeleteChapter = (bookId: string, item: Chapter) => {
    const isDraft = item.id === 'new'
    setDialog({
      title: isDraft ? '放弃这篇未保存的章节？' : '删除章节《' + item.title + '》？',
      description: isDraft ? '当前章节内容尚未保存。' : chapterSubtreeIds(books.find((book) => book.id === bookId)?.chapters ?? [], item.id).size > 1 ? '该章节及其子章节都会被删除，删除后无法恢复。' : '删除后无法恢复。',
      confirmLabel: isDraft ? '放弃章节' : '删除章节',
      destructive: true,
      onConfirm: () => { void deleteChapter(bookId, item.id) },
    })
  }

  const addTag = async (rawValue: string, existing: string[], onAdd: (tag: string) => void) => {
    const value = rawValue.trim()
    if (!value || existing.includes(value)) return
    const tag = await api.ensureTag(value)
    if (!existing.includes(tag.name)) onAdd(tag.name)
  }

  const saveBook = async (id: string) => {
    const draft = books.find((item) => item.id === id)
    if (!draft) return
    setActionError('')
    try {
      const saved = await api.updateBook(draft)
      setBooks((current) => current.map((item) => item.id === id ? { ...saved, chapters: item.chapters, chapterCount: item.chapters.length } : item))
      notify('书籍已保存')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '保存书籍失败')
    }
  }

  const saveChapter = async (bookId: string, chapterId: string) => {
    const draft = chapterId === 'new'
      ? chapterDraft?.bookId === bookId ? chapterDraft.chapter : undefined
      : books.find((item) => item.id === bookId)?.chapters.find((item) => item.id === chapterId)
    if (!draft) return
    setActionError('')
    if (!draft.title.trim() || !hasChapterContent(draft.body)) {
      setActionError('章节标题和正文不能为空。')
      return
    }
    try {
      const saved = chapterId === 'new' ? await api.createChapter(bookId, draft) : await api.updateChapter(bookId, draft)
      if (chapterId === 'new') setChapterTotal((current) => current + 1)
      setBooks((current) => current.map((item) => item.id === bookId ? { ...item, updatedAt: saved.updatedAt, chapters: chapterId === 'new' ? [...item.chapters, saved] : item.chapters.map((entry) => entry.id === chapterId ? saved : entry), chapterCount: chapterId === 'new' ? (item.chapterCount ?? item.chapters.length) + 1 : item.chapterCount } : item))
      if (chapterId === 'new') {
        setChapterDraft(null)
        navigate('/books/' + encodeURIComponent(bookId) + '/chapters/' + encodeURIComponent(saved.id), true)
      }
      notify('章节已保存')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '保存章节失败')
    }
  }

  const exportContent = async () => {
    setActionError('')
    try {
      const backup = await api.exportWorkspace()
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }))
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'zhijian-export.json'; anchor.click(); URL.revokeObjectURL(url); notify('导出文件已生成')
      const exportedAt = new Date().toISOString()
      setLastBackupAt(exportedAt)
      localStorage.setItem('zhijian:lastBackupAt', exportedAt)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '导出失败')
    }
  }
  const importContent = async (file?: File) => {
    if (!file) return
    setImportError('')
    try {
      const value: unknown = JSON.parse(await file.text())
      if (!value || typeof value !== 'object' || !('notes' in value) || !('books' in value)) throw new Error('找不到知笺笔记和书籍数据')
      const data = value as Partial<WorkspaceBackup>
      if (!Array.isArray(data.notes) || !Array.isArray(data.books)) throw new Error('导出文件结构不正确')
      if (data.lifeRecords !== undefined && !Array.isArray(data.lifeRecords)) throw new Error('生活记录数据结构不正确')
      const books = data.books.map((book) => {
        if (!book || typeof book !== 'object') throw new Error('书籍数据结构不正确')
        return { ...book, title: typeof book.title === 'string' ? book.title : '', chapters: Array.isArray(book.chapters) ? book.chapters : [] }
      })
      setPendingImport({ notes: data.notes, books, lifeRecords: data.lifeRecords ?? [] })
    } catch (error) { setImportError(error instanceof Error ? error.message : '无法读取此文件') }
    finally { if (importRef.current) importRef.current.value = '' }
  }
  const confirmImport = async () => {
    if (!pendingImport || importing) return
    if (noteDirty) {
      setImportError('请先保存当前笔记，再恢复备份。')
      return
    }
    setImporting(true)
    setImportError('')
    try {
      await api.importWorkspace(pendingImport)
      await loadWorkspace()
      setPendingImport(null)
      notify('备份内容已导入')
    } catch (error) {
      setImportError(error instanceof Error ? error.message : '恢复备份失败')
    } finally {
      setImporting(false)
    }
  }
  const cancelImport = () => {
    if (importing) return
    setPendingImport(null)
    setImportError('')
  }

  const blockerDialog: AppDialogState | null = blocker.state === 'blocked' && note ? {
      title: '笔记尚未保存',
      description: '保存后继续前往目标页面，也可以放弃本次修改。',
      confirmLabel: '保存并离开',
      onConfirm: () => { void saveNote(note.id, () => blocker.proceed()) },
      discardLabel: '放弃更改',
      onDiscard: () => {
        if (note.id === 'new') {
          setNoteDraft(null)
          markNoteDirty(false)
          blocker.proceed()
          return
        }
        void api.loadWorkspace().then((data) => {
          setNotes(data.notes)
          setBooks(data.books)
          markNoteDirty(false)
          blocker.proceed()
        }).catch((error: unknown) => {
          setActionError(error instanceof Error ? error.message : '无法放弃修改，请重试')
        })
      },
    } : null

  if (location.pathname === '/mobile-preview') return <MobilePreview />
  if (authStatus === 'checking') return <main className="workspace-state"><span className="spinner" /> 正在检查登录状态</main>
  if (authStatus === 'signed-out' && page !== 'login') return <main className="workspace-state"><span className="spinner" /> 正在前往登录页</main>
  if (authStatus === 'signed-in' && page === 'login') return <main className="workspace-state"><span className="spinner" /> 正在打开工作区</main>
  if (authStatus === 'signed-out') return <LoginPage loading={loginLoading} error={loginError} onSubmit={submitLogin} />

  if (workspaceStatus === 'loading' || workspaceStatus === 'idle') return <main className="workspace-state"><span className="spinner" /> 正在连接本地知识库</main>
  if (workspaceStatus === 'error') return <main className="workspace-state"><div className="workspace-state-panel"><span className="workspace-error-icon"><X size={18} /></span><h1>无法连接知笺服务</h1><p>{workspaceError}</p><Button onClick={() => { setWorkspaceStatus('loading'); void loadWorkspace() }}>重新连接</Button></div></main>

  const matches = [...searchedNotes.slice(0, 3).map((item) => ({ key: item.id, icon: <FileText size={16} />, title: noteExcerpt(item), detail: item.tags.map((tag) => '#' + tag).join(' '), run: () => openNote(item) })), ...searchedBooks.slice(0, 2).map((item) => ({ key: item.id, icon: <BookOpen size={16} />, title: item.title, detail: item.chapters.length + ' 个章节 · ' + item.description, run: () => openBook(item) })), ...searchedChapters.slice(0, 2).map(({ book: parent, chapter: item }) => ({ key: item.id, icon: <FileText size={16} />, title: item.title, detail: parent.title + ' · ' + chapterExcerpt(item), run: () => openChapter(parent, item) }))]
  const sidebarBooks = book && !books.slice(0, 4).some((item) => item.id === book.id) ? [book, ...books.slice(0, 3)] : books.slice(0, 4)
  const runCommand = (action: () => void) => { action(); setQuery(''); setCommandOpen(false) }

  const readingMode = page === 'book-read' || page === 'chapter-read' || (page === 'chapter' && isMobile && route.chapterId !== 'new')
  return <div className={'app-shell' + (compactMode ? ' compact-mode' : '') + (isMobile ? ' mobile-app' : '') + (page === 'chapter' && (!isMobile || route.chapterId === 'new') ? ' chapter-editor-shell' : '') + (page === 'note' ? ' note-editor-shell' : '') + (readingMode ? ' reading-shell' : '')}>
    {mobileNavOpen && <button className="mobile-scrim" aria-label="关闭导航" onClick={() => setMobileNavOpen(false)} />}
    <aside className={'sidebar' + (mobileNavOpen ? ' sidebar-open' : '')}>
      <div className="sidebar-head"><button className="brand-button" onClick={() => go('timeline')}><BrandMark /><span>知笺</span><ChevronDown size={14} className="brand-chevron" /></button><Button variant="ghost" size="icon-sm" className="mobile-close" aria-label="关闭导航" onClick={() => setMobileNavOpen(false)}><PanelLeftClose size={17} /></Button></div>
      <div className="sidebar-scroll">
        <div className="nav-group"><p className="nav-label">记录</p><NavItem active={page === 'timeline'} icon={<LayoutGrid size={17} />} label="笔记时间线" onClick={() => go('timeline')} /><NavItem active={page === 'life'} icon={<ImagePlus size={17} />} label="生活记录" onClick={() => navigate('/life')} /><NavItem active={page === 'notes' || page === 'note'} icon={<FileText size={17} />} label="全部笔记" count={noteTotal} onClick={() => go('notes')} /></div>
        <div className="nav-group book-nav-group"><p className="nav-label">知识书架</p><NavItem active={page === 'books'} icon={<BookOpen size={17} />} label="所有书籍" count={bookTotal} onClick={() => go('books')} />{sidebarBooks.map((item) => { const active = (page === 'book' || page === 'book-read' || page === 'chapter' || page === 'chapter-read') && route.bookId === item.id; return <button className={'nav-item notebook-item' + (active ? ' active' : '')} key={item.id} aria-current={active ? 'page' : undefined} onClick={() => openBook(item)}><span className={'book-nav-mark ' + (item.cover.startsWith('/api/uploads/covers/') ? 'image' : item.cover)} style={item.cover.startsWith('/api/uploads/covers/') ? { backgroundImage: 'url("' + item.cover + '")' } : undefined} /><span>{item.title}</span></button> })}</div>
        <div className="nav-group"><p className="nav-label">整理</p><NavItem active={page === 'search'} icon={<Search size={17} />} label="搜索" onClick={() => go('search')} /><NavItem active={page === 'tags'} icon={<Hash size={17} />} label="标签" count={allTags.length} onClick={() => go('tags')} /></div>
        <div className="nav-group"><p className="nav-label">管理</p><NavItem active={page === 'settings'} icon={<Settings2 size={17} />} label="设置与迁移" onClick={() => go('settings')} /></div>
      </div>
      <div className="sidebar-footer"><button className="profile-row" onClick={() => void signOut()}><span className="profile-avatar">{accountName.slice(0, 1) || '我'}</span><span className="profile-copy"><strong>{accountName}</strong><small>个人账户</small></span><LogOut size={15} /></button></div>
    </aside>
    <div className="app-main"><header className="topbar"><div className="topbar-leading"><Button variant="ghost" size="icon-sm" className="mobile-menu" aria-label="打开导航" onClick={() => setMobileNavOpen(true)}><Menu size={18} /></Button><span className="breadcrumbs"><span>知笺</span><span className="crumb-sep">/</span><strong>{title}</strong></span></div><div className="topbar-actions"><button className="global-search-trigger" onClick={() => { setCommandOpen(true); setQuery('') }}><Search size={15} /><span>搜索笔记、书籍或章节</span><kbd>⌘ K</kbd></button><button className="top-avatar" aria-label="退出登录" onClick={() => void signOut()}>{accountName.slice(0, 1) || '我'}</button></div></header>
      <main className="page-content">
        {actionError && <div className="api-error-banner" role="alert"><span>{actionError}</span><Button variant="ghost" size="icon-xs" aria-label="关闭错误提示" onClick={() => setActionError('')}><X size={14} /></Button></div>}
        {page === 'timeline' && <TimelinePage userName={accountName} notes={notes} books={books} onOpen={openNote} onOpenChapter={openChapter} onCreate={createNote} />}
        {page === 'life' && <LifePage composerOpen={lifeComposerOpen} onComposerOpenChange={setLifeComposerOpen} />}
        {page === 'notes' && <NotesPage notes={searchedNotes} total={noteTotal} query={query} onQuery={setQuery} onOpen={openNote} onDelete={confirmDeleteNote} onCreate={createNote} more={notes.length < noteTotal} loadingMore={loadingMore} onMore={() => void loadMore('notes')} />}
        {page === 'note' && note && <NoteEditorPage note={note} onTitle={(value) => updateNote(note.id, { title: value })} onBody={(value) => updateNote(note.id, { body: value })} onAddTag={(value) => addTag(value, note.tags, (tag) => updateNote(note.id, { tags: [...note.tags, tag] }))} onBack={() => go('notes')} onSave={() => void saveNote(note.id)} onDelete={() => confirmDeleteNote(note.id)} />}
        {page === 'books' && <BooksPage books={searchedBooks} total={bookTotal} query={query} onQuery={setQuery} onOpen={openBook} onDelete={confirmDeleteBook} onCreate={createBook} more={books.length < bookTotal} loadingMore={loadingMore} onMore={() => void loadMore('books')} />}
        {page === 'book-create' && <BookCreatePage onBack={() => go('books')} onSubmit={submitBookCreate} isSubmitting={bookCreateLoading} />}
        {page === 'book' && book && <BookDetailPage book={book} onUpdate={(value) => updateBook(book.id, value)} onSave={() => void saveBook(book.id)} onDelete={() => confirmDeleteBook(book)} onAddTag={(value) => addTag(value, book.tags, (tag) => updateBook(book.id, { tags: [...book.tags, tag] }))} onChapter={(item) => openChapter(book, item)} onRead={(item) => readChapter(book, item)} onReadBook={() => readBook(book)} onDeleteChapter={(item) => confirmDeleteChapter(book.id, item)} onCreate={createChapter} onBack={() => go('books')} />}
        {page === 'book-read' && <></>}
        {page === 'chapter' && book && chapter && (isMobile && chapter.id !== 'new' ? <ChapterReaderPage book={book} chapter={chapter} onBack={() => openBook(book)} onReadChapter={(item) => readChapter(book, item)} /> : <Suspense fallback={<EditorLoading />}><ChapterEditor key={chapter.id} note={{ id: chapter.id, title: chapter.title, body: chapter.body, tags: chapter.tags, updatedAt: chapter.updatedAt, parentTitle: book.title }} onTitleChange={(value) => updateChapter(book.id, chapter.id, { title: value })} onBodyChange={(value) => updateChapter(book.id, chapter.id, { body: value })} onAddTag={(value) => addTag(value, chapter.tags, (tag) => updateChapter(book.id, chapter.id, { tags: [...chapter.tags, tag] }))} onUploadImage={async (file) => (await api.uploadNoteImage(file)).url} onBack={() => openBook(book)} onSave={() => void saveChapter(book.id, chapter.id)} onDelete={() => confirmDeleteChapter(book.id, chapter)} /> </Suspense>)}
        {page === 'chapter-read' && book && chapter && <ChapterReaderPage book={book} chapter={chapter} onBack={() => openBook(book)} onReadChapter={(item) => readChapter(book, item)} />}
        {page === 'search' && <SearchPage notes={searchedNotes} books={searchedBooks} chapters={searchedChapters} query={query} onQuery={setQuery} onNote={openNote} onBook={openBook} onChapter={openChapter} onCommand={() => setCommandOpen(true)} more={notes.length < noteTotal || books.length < bookTotal} loadingMore={loadingMore} onMore={() => void loadMoreSearch()} />}
        {page === 'tags' && <TagsPage onNote={openNote} onBook={openBook} onChapter={openChapter} />}
        {page === 'settings' && <SettingsPage darkMode={darkMode} compactMode={compactMode} setCompactMode={setCompactMode} landingPage={landingPage} setLandingPage={setLandingPage} noteCount={noteTotal} bookCount={bookTotal} chapterCount={chapterTotal} lastBackupAt={lastBackupAt} tab={settingsTab} setTab={setSettingsTab} onExport={exportContent} onImport={() => importRef.current?.click()} importError={importError} onFile={(file) => void importContent(file)} importRef={importRef} />}
      </main>
    </div>
    <nav className="mobile-bottom-nav" aria-label="主导航">
      <button type="button" className={page === 'timeline' ? 'active' : ''} aria-current={page === 'timeline' ? 'page' : undefined} onClick={() => go('timeline')}><LayoutGrid size={19} /><span>首页</span></button>
      <button type="button" className={page === 'life' ? 'active' : ''} aria-current={page === 'life' ? 'page' : undefined} onClick={() => navigate('/life')}><ImagePlus size={19} /><span>生活</span></button>
      <button type="button" className="mobile-create-action" aria-expanded={mobileCreateOpen} aria-controls="mobile-create-sheet" aria-label="新建记录" onClick={() => setMobileCreateOpen(true)}><span><Plus size={21} /></span><small>新建</small></button>
      <button type="button" className={page === 'notes' || page === 'note' ? 'active' : ''} aria-current={page === 'notes' || page === 'note' ? 'page' : undefined} onClick={() => go('notes')}><FileText size={19} /><span>笔记</span></button>
      <button type="button" className={page === 'books' || page === 'book' || page === 'book-create' || page === 'book-read' || page === 'chapter' || page === 'chapter-read' ? 'active' : ''} aria-current={page === 'books' || page === 'book' || page === 'book-create' || page === 'book-read' || page === 'chapter' || page === 'chapter-read' ? 'page' : undefined} onClick={() => go('books')}><BookOpen size={19} /><span>书架</span></button>
    </nav>
    {mobileCreateOpen && <div className="mobile-create-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setMobileCreateOpen(false) }}><section className="mobile-create-sheet" id="mobile-create-sheet" role="dialog" aria-modal="true" aria-labelledby="mobile-create-title"><div className="mobile-create-sheet-head"><h2 id="mobile-create-title">新建记录</h2><button type="button" aria-label="关闭" onClick={() => setMobileCreateOpen(false)}><X size={19} /></button></div><button type="button" className="mobile-create-option" onClick={() => { setMobileCreateOpen(false); createNote() }}><span className="mobile-create-option-icon note"><FileText size={19} /></span><span><strong>笔记</strong><small>快速记下想法和内容</small></span><ArrowRight size={17} /></button><button type="button" className="mobile-create-option" onClick={() => { setMobileCreateOpen(false); setLifeComposerOpen(true); navigate('/life') }}><span className="mobile-create-option-icon life"><ImagePlus size={19} /></span><span><strong>生活记录</strong><small>添加文字、地点和照片</small></span><ArrowRight size={17} /></button></section></div>}
    {commandOpen && <div className="command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCommandOpen(false) }}><section className="command-dialog" role="dialog" aria-modal="true" aria-label="搜索与命令"><div className="command-input-row"><Search size={18} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索笔记、书籍和章节……" /><kbd>ESC</kbd><Button variant="ghost" size="icon-xs" aria-label="关闭" onClick={() => setCommandOpen(false)}><X size={15} /></Button></div><div className="command-results">{query.trim() ? <>{matches.length ? matches.map((item) => <button className="command-result" key={item.key} onClick={() => runCommand(item.run)}>{item.icon}<span><strong>{item.title}</strong><small>{item.detail}</small></span><ArrowRight size={14} /></button>) : <EmptyState title="没有匹配的内容" description="换个关键词，或新建一条笔记。" />}</> : <><p className="command-section-label">快速操作</p><button className="command-result" onClick={() => runCommand(createNote)}><FilePlus2 size={16} /><span><strong>快速记一条</strong><small>打开纯文本速记</small></span><kbd>N</kbd></button><button className="command-result" onClick={() => runCommand(createBook)}><BookOpen size={16} /><span><strong>新建知识书</strong><small>创建一本带章节目录的书</small></span><kbd>⌘ B</kbd></button><button className="command-result" onClick={() => runCommand(() => go('timeline'))}><LayoutGrid size={16} /><span><strong>回到时间线</strong><small>浏览最近笔记和章节</small></span><kbd>G H</kbd></button></>}</div><div className="command-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>↵</kbd> 打开</span><span><kbd>ESC</kbd> 关闭</span></div></section></div>}
    {toast && <div className="toast-message"><Check size={15} /> {toast}</div>}
    <AppDialog state={dialog ?? blockerDialog} onConfirm={() => { (dialog ?? blockerDialog)?.onConfirm(); if (dialog) setDialog(null) }} onClose={() => { setDialog(null); if (blocker.state === 'blocked') blocker.reset() }} />
    <RestoreBackupDialog backup={pendingImport} busy={importing} error={importError} onConfirm={() => void confirmImport()} onClose={cancelImport} />
  </div>
}

function LoginPage({ loading, error, onSubmit }: { loading: boolean; error: string; onSubmit: (username: string, password: string) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [currentYear] = useState(() => new Date().getFullYear())
  return <main className="login-screen"><section className="login-story"><div className="login-brand"><BrandMark /><span>知笺</span></div><div className="login-story-copy"><span className="eyebrow"><BookOpen size={14} /> 让想法有处安放</span><h1>把零散的灵感，<br />慢慢写成自己的知识。</h1><p>一个安静、清晰的个人笔记空间。</p></div><div className="story-foot"><span className="story-line" /> 先记下来，再慢慢整理。</div></section><section className="login-form-wrap"><form className="login-form" onSubmit={(event) => { event.preventDefault(); onSubmit(username.trim(), password) }}><span className="form-kicker">个人知识库</span><h2>登录知笺</h2><label className="field-label" htmlFor="login-username">账号</label><input id="login-username" className="text-field" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required /><label className="field-label" htmlFor="login-password">密码</label><input id="login-password" className="text-field" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />{error && <p className="inline-error" role="alert">{error}</p>}<Button type="submit" className="login-submit" disabled={loading || !username.trim() || !password}>{loading ? <><span className="spinner" /> 正在验证</> : <>登录并进入 <ArrowRight size={16} /></>}</Button></form><div className="login-form-foot"><span>© {currentYear} 知笺</span></div></section></main>
}

function BrandMark() { return <img className="brand-mark" src="/logo-mark.svg" alt="" aria-hidden="true" /> }
function NavItem({ active, icon, label, count, onClick }: { active: boolean; icon: ReactNode; label: string; count?: number; onClick: () => void }) { return <button className={'nav-item' + (active ? ' active' : '')} onClick={onClick}>{icon}<span>{label}</span>{count !== undefined && <span className="nav-count">{count}</span>}</button> }
function PageHeading({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description?: string; action?: ReactNode }) { return <div className="page-heading"><div>{eyebrow && <p className="page-eyebrow">{eyebrow}</p>}<h1>{title}</h1>{description && <p className="page-description">{description}</p>}</div>{action && <div className="heading-action">{action}</div>}</div> }
function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) { return <div className="empty-state"><span className="empty-icon"><FolderOpen size={21} /></span><h3>{title}</h3><p>{description}</p>{action}</div> }
function EditorLoading() { return <div className="editor-loading"><span /><span /><span /><span /></div> }

function TimelinePage({ userName, notes, books, onOpen, onOpenChapter, onCreate }: { userName: string; notes: Note[]; books: Book[]; onOpen: (note: Note) => void; onOpenChapter: (book: Book, chapter: Chapter) => void; onCreate: () => void }) {
  const [period, setPeriod] = useState<'全部' | '本周'>('全部')
  const [now] = useState(() => new Date())
  const hour = now.getHours()
  const greeting = hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
  const dateLabel = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(now)
  const noteRows = notes.map((item) => ({ id: item.id, title: noteExcerpt(item), excerpt: item.title ? item.body.trim().slice(0, 120) : '', updatedAt: item.updatedAt, timestamp: Date.parse(item.updatedAtISO ?? ''), kind: '笔记', tags: item.tags, open: () => onOpen(item) }))
  const chapterRows = books.flatMap((parent) => parent.chapters.map((item) => ({ id: item.id, title: item.title, excerpt: chapterExcerpt(item), updatedAt: item.updatedAt, timestamp: Date.parse(item.updatedAtISO ?? ''), kind: parent.title, tags: item.tags, open: () => onOpenChapter(parent, item) })))
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)).getTime()
  const rows = [...noteRows, ...chapterRows].filter((item) => period === '全部' || (Number.isFinite(item.timestamp) && item.timestamp >= weekStart && item.timestamp <= now.getTime())).sort((a, b) => b.timestamp - a.timestamp).slice(0, 8)
  return <div className="content-wrap timeline-page"><PageHeading eyebrow={dateLabel} title={`${greeting}，${userName || '朋友'}`} description="先记下今天的想法，再慢慢整理成知识。" action={<Button onClick={onCreate}><FilePlus2 size={15} /> 快速记一条</Button>} /><section className="overview-strip"><div className="overview-item"><span className="overview-icon mint"><FileText size={16} /></span><div><strong>{notes.length}</strong><small>条笔记</small></div></div><div className="overview-item"><span className="overview-icon blue"><BookOpen size={16} /></span><div><strong>{books.length}</strong><small>本知识书</small></div></div><div className="overview-item"><span className="overview-icon coral"><Tag size={16} /></span><div><strong>{new Set(notes.flatMap((item) => item.tags)).size}</strong><small>个笔记标签</small></div></div><div className="overview-note"><FileText size={15} /><span>好想法先记下来，再找时间整理。</span></div></section><div className="section-toolbar"><div><h2>最近活动</h2><span className="subtle-count">笔记与章节</span></div><div className="segment-control"><button className={period === '全部' ? 'selected' : ''} onClick={() => setPeriod('全部')}>全部</button><button className={period === '本周' ? 'selected' : ''} onClick={() => setPeriod('本周')}>本周</button></div></div>{rows.length ? <div className="timeline-list">{rows.map((item) => <button className={'timeline-row' + (item.kind === '笔记' ? ' timeline-row-note' : '')} key={item.kind + item.id} onClick={item.open}><span className={'timeline-marker ' + (item.kind === '笔记' ? 'mint' : 'blue')}>{item.kind === '笔记' ? <FileText size={15} /> : <BookOpen size={15} />}</span><span className="timeline-copy"><span className="timeline-meta">{item.updatedAt} <span className="timeline-notebook">{item.kind}</span></span><strong>{item.title}</strong>{item.excerpt && <span className="timeline-excerpt">{item.excerpt}</span>}<span className="tag-row">{item.tags.map((tag) => <span className="tag-chip" key={tag}>#{tag}</span>)}</span></span><ArrowRight className="row-arrow" size={16} /></button>)}</div> : <EmptyState title="还没有内容" description="从页面上方快速记下一条想法。" />}<div className="timeline-end"><span /> 今天的记录从这里开始 <span /></div></div>
}

function NotesPage({ notes, total, query, onQuery, onOpen, onDelete, onCreate, more, loadingMore, onMore }: { notes: Note[]; total: number; query: string; onQuery: (value: string) => void; onOpen: (note: Note) => void; onDelete: (id: string) => void; onCreate: () => void; more: boolean; loadingMore: boolean; onMore: () => void }) {
  return <div className="content-wrap notes-page"><PageHeading eyebrow="轻量记录，随时回看" title="我的笔记" description="不必先分类，把脑海里的想法记下来。" action={<Button onClick={onCreate}><Plus size={15} /> 快速记一条</Button>} /><div className="notes-controls notes-only-controls"><span className="list-summary"><FileText size={15} /> {notes.length} / {total} 条笔记</span><label className="inline-search"><Search size={15} /><input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="筛选笔记" /></label></div>{notes.length ? <div className="memo-list">{notes.map((item) => <article className="memo-row" key={item.id}><div className="memo-row-header"><span className="memo-time">{item.updatedAt}</span><Button variant="ghost" size="icon-sm" className="memo-delete-button" aria-label="删除笔记" title="删除笔记" onClick={() => onDelete(item.id)}><Trash2 size={15} /></Button></div><button className="memo-open" onClick={() => onOpen(item)} aria-label={'打开笔记：' + noteExcerpt(item)}><span className="memo-body"><strong className="note-content-preview">{noteExcerpt(item)}</strong>{item.title && item.body.trim() && <span className="note-content-preview">{item.body.trim()}</span>}{item.tags.length > 0 && <span className="tag-row">{item.tags.map((tag) => <span className="tag-chip" key={tag}>#{tag}</span>)}</span>}</span><ArrowRight size={15} /></button></article>)}</div> : <EmptyState title={query ? '没有找到匹配笔记' : '还没有笔记'} description={query ? '试试其他关键词，或清除筛选。' : '先记下一条想法，整理可以稍后再做。'} action={query ? <Button variant="outline" onClick={() => onQuery('')}>清除筛选</Button> : undefined} />}{more && <div className="list-load-more"><Button variant="outline" onClick={onMore} disabled={loadingMore}>{loadingMore ? '正在加载' : '加载更多笔记'}</Button></div>}</div>
}

function NoteEditorPage({ note, onTitle, onBody, onAddTag, onBack, onSave, onDelete }: { note: Note; onTitle: (value: string) => void; onBody: (value: string) => void; onAddTag: (value: string) => Promise<void>; onBack: () => void; onSave: () => void; onDelete: () => void }) {
  return <div className="note-editor-page"><div className="note-editor-topline"><button className="back-link" onClick={onBack}><ArrowLeft size={15} /> 全部笔记</button><div className="editor-state"><span className="saved-dot" /> 纯文本速记</div><div className="editor-actions"><Button size="sm" onClick={onSave}><Check size={14} /> 完成</Button><Button variant="ghost" size="icon-sm" className="note-delete-button" aria-label="删除笔记" title="删除笔记" onClick={onDelete}><Trash2 size={16} /></Button></div></div><section className="memo-paper"><div className="memo-paper-meta"><FileText size={14} /><span>个人笔记</span><span>·</span><span>{note.updatedAt}</span></div><input className="memo-title-input" aria-label="笔记标题" placeholder="添加标题" value={note.title} onChange={(event) => onTitle(event.target.value)} /><textarea autoFocus className="memo-textarea" aria-label="笔记正文" placeholder="写下此刻想到的事……" value={note.body} onChange={(event) => onBody(event.target.value)} /><div className="memo-editor-footer"><TagInput tags={note.tags} onAdd={onAddTag} /><span>{note.body.length} 字 · 纯文本</span></div></section></div>
}

function BooksPage({ books, total, query, onQuery, onOpen, onDelete, onCreate, more, loadingMore, onMore }: { books: Book[]; total: number; query: string; onQuery: (value: string) => void; onOpen: (book: Book) => void; onDelete: (book: Book) => void; onCreate: () => void; more: boolean; loadingMore: boolean; onMore: () => void }) {
  return <div className="content-wrap books-page"><PageHeading eyebrow="按主题编成一本本书" title="知识书架" description="以主题汇成书，沿章节继续阅读。" action={<Button onClick={onCreate}><Plus size={15} /> 新建书籍</Button>} /><div className="books-toolbar"><span className="list-summary"><BookOpen size={15} /> {books.length} / {total} 本书</span><label className="inline-search"><Search size={15} /><input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="搜索书籍" /></label></div>{books.length ? <div className="books-grid">{books.map((item) => <article className="book-card" key={item.id}><button className="book-card-open" onClick={() => onOpen(item)} aria-label={'打开书籍：' + item.title}><BookCover cover={item.cover} title={item.title} /><span className="book-card-copy"><strong>{item.title}</strong><small>{item.description}</small><span className="book-card-tags">{item.tags.slice(0, 3).map((tag) => <i key={tag}>#{tag}</i>)}</span><span className="book-card-meta">{item.chapters.length} 个章节 <i>·</i> 更新于 {item.updatedAt}</span></span><ArrowRight size={16} className="book-card-arrow" /></button><Button variant="ghost" size="icon-sm" className="book-card-delete" aria-label={'删除书籍：' + item.title} title="删除书籍" onClick={() => onDelete(item)}><Trash2 size={15} /></Button></article>)}</div> : <EmptyState title={query ? '没有找到书籍' : '书架还是空的'} description={query ? '试试其他书名，或清除搜索。' : '点击页面上方新建一本知识书。'} action={query ? <Button variant="outline" onClick={() => onQuery('')}>清除搜索</Button> : undefined} />}{more && <div className="list-load-more"><Button variant="outline" onClick={onMore} disabled={loadingMore}>{loadingMore ? '正在加载' : '加载更多书籍'}</Button></div>}</div>
}

function BookCover({ cover, title, large = false }: { cover: string; title: string; large?: boolean }) {
  const uploaded = cover.startsWith('/api/uploads/covers/')
  return <span className={'book-cover' + (large ? ' book-cover-large' : '') + (uploaded ? ' book-cover-photo' : ' ' + cover)}>
    {uploaded && <img src={cover} alt="" loading={large ? 'eager' : 'lazy'} />}
    <span className="book-cover-spine" />
    {!uploaded && <BookOpen size={large ? 27 : 22} />}
    {!uploaded && <span className="book-cover-name">{title}</span>}
    {!uploaded && <span className="book-cover-mark">知笺</span>}
  </span>
}

function BookCreatePage({ onBack, onSubmit, isSubmitting }: { onBack: () => void; onSubmit: (draft: BookCreateInput) => void; isSubmitting: boolean }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [tagValue, setTagValue] = useState('')
  const [coverFile, setCoverFile] = useState<File | null>(null)
  const [coverPreview, setCoverPreview] = useState('')
  const [coverError, setCoverError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const previewRef = useRef('')
  useEffect(() => () => { if (previewRef.current) URL.revokeObjectURL(previewRef.current) }, [])

  const chooseCover = (file?: File) => {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setCoverError('封面仅支持 JPG、PNG 或 WebP 图片。')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      setCoverError('封面图片不能超过 10 MB。')
      return
    }
    setCoverError('')
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    previewRef.current = URL.createObjectURL(file)
    setCoverPreview(previewRef.current)
    setCoverFile(file)
  }
  const addTag = () => {
    const value = tagValue.trim()
    if (value && !tags.includes(value)) setTags((current) => [...current, value])
    setTagValue('')
  }

  return <div className="content-wrap book-create-page">
    <button className="back-link book-back-link" onClick={onBack}><ArrowLeft size={15} /> 返回书架</button>
    <PageHeading eyebrow="知识书架" title="新建一本知识书" description="为一个长期主题建好书架，再逐步补充章节。" />
    <form className="book-create-layout" onSubmit={(event) => { event.preventDefault(); if (title.trim() && !isSubmitting) onSubmit({ title: title.trim(), description: description.trim(), tags, coverFile }) }}>
      <section className="book-create-fields">
        <label className="book-create-field"><span>书名 <i>必填</i></span><input autoFocus required maxLength={300} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：设计系统札记" /></label>
        <label className="book-create-field"><span>简介</span><textarea rows={4} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="这本书准备整理什么？" /></label>
        <div className="book-create-field"><span>标签</span><div className="book-create-tags">{tags.map((tag) => <span className="book-create-tag" key={tag}>#{tag}<button type="button" aria-label={'移除标签 ' + tag} onClick={() => setTags((current) => current.filter((item) => item !== tag))}><X size={12} /></button></span>)}<input aria-label="添加标签" value={tagValue} onChange={(event) => setTagValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addTag() } }} placeholder="输入后按回车" /></div></div>
        <div className="book-create-actions"><Button type="button" variant="outline" onClick={onBack} disabled={isSubmitting}>取消</Button><Button type="submit" disabled={!title.trim() || isSubmitting}>{isSubmitting ? <><span className="spinner" /> 正在创建</> : <><Plus size={15} /> 创建书籍</>}</Button></div>
      </section>
      <section className="book-cover-editor" aria-label="书籍封面">
        <div className="book-cover-editor-heading"><div><h2>封面</h2><p>上传一张图片，让书架更容易辨认。</p></div><span>可选</span></div>
        <div className="book-cover-preview">{coverPreview ? <img src={coverPreview} alt="封面预览" /> : <div className="book-cover-placeholder"><span className="book-cover-spine" /><BookOpen size={30} /><strong>{title.trim() || '书籍名称'}</strong><small>知笺 · 知识书</small></div>}</div>
        <input ref={fileRef} className="visually-hidden" type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" onChange={(event) => chooseCover(event.target.files?.[0])} />
        {coverPreview ? <div className="book-cover-file-row"><span>{coverFile?.name}</span><div><Button type="button" variant="outline" size="sm" onClick={() => { if (fileRef.current) fileRef.current.value = ''; fileRef.current?.click() }}><Upload size={13} /> 替换</Button><Button type="button" variant="ghost" size="icon-sm" aria-label="移除封面" onClick={() => { if (previewRef.current) URL.revokeObjectURL(previewRef.current); previewRef.current = ''; setCoverPreview(''); setCoverFile(null); if (fileRef.current) fileRef.current.value = '' }}><Trash2 size={14} /></Button></div></div> : <button type="button" className="book-cover-upload" onClick={() => fileRef.current?.click()}><Upload size={15} /><span>选择封面图片</span></button>}
        <p className="book-cover-hint">JPG、PNG 或 WebP，最大 10 MB</p>
        {coverError && <p className="inline-error" role="alert">{coverError}</p>}
      </section>
    </form>
  </div>
}

function BookDetailPage({ readOnly = false, book, onUpdate, onSave, onDelete, onAddTag, onChapter, onRead, onReadBook, onDeleteChapter, onCreate, onBack }: { readOnly?: boolean; book: Book; onUpdate: (value: Partial<Book>) => void; onSave: () => void; onDelete: () => void; onAddTag: (value: string) => Promise<void>; onChapter: (chapter: Chapter) => void; onRead: (chapter: Chapter) => void; onReadBook: () => void; onDeleteChapter: (chapter: Chapter) => void; onCreate: (parentId?: string) => void; onBack: () => void }) {
  const [collapsedChapterIds, setCollapsedChapterIds] = useState<Set<string>>(() => new Set())
  const savedChapterId = localStorage.getItem(readingProgressKey(book.id))
  const hasReadingProgress = book.chapters.some((item) => item.id === savedChapterId)
  const toggleChapter = (chapterId: string) => setCollapsedChapterIds((current) => {
    const next = new Set(current)
    if (next.has(chapterId)) next.delete(chapterId)
    else next.add(chapterId)
    return next
  })
  const renderBranch = (parentId: string | null): ReactNode => book.chapters
    .filter((item) => item.parentId === parentId)
    .map((item) => {
      const children = book.chapters.some((chapter) => chapter.parentId === item.id)
      const collapsed = collapsedChapterIds.has(item.id)
      return <div className="chapter-branch" key={item.id}>
        <div className={'chapter-row' + (parentId === null ? ' chapter-row-root' : ' chapter-row-child')}>
          <button className="chapter-row-open" onClick={() => onChapter(item)}><span className="chapter-row-mark" aria-hidden="true"><FileText size={parentId === null ? 16 : 14} /></span><span className="chapter-row-copy"><strong>{item.title}</strong><span className="chapter-row-meta">{item.tags.map((tag) => <i key={tag}>#{tag}</i>)}{children && <small>{book.chapters.filter((chapter) => chapter.parentId === item.id).length} 个子章节</small>}</span></span><ArrowRight className="chapter-row-arrow" size={15} /></button>
          <span className="chapter-row-actions">
            {children && <Button variant="ghost" size="icon-sm" className="chapter-collapse-toggle" aria-label={(collapsed ? '展开' : '折叠') + '“' + item.title + '”的子章节'} aria-expanded={!collapsed} aria-controls={'chapter-children-' + item.id} title={collapsed ? '展开子章节' : '折叠子章节'} onClick={() => toggleChapter(item.id)}>{collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}</Button>}
            <Button variant="ghost" size="icon-sm" className="chapter-read-button" aria-label={'阅读章节：' + item.title} title="阅读模式" onClick={() => onRead(item)}><Eye size={15} /></Button>
            {!readOnly && <><Button variant="ghost" size="icon-sm" className="chapter-add-child" aria-label={'添加“' + item.title + '”的子章节'} title="添加子章节" onClick={() => { setCollapsedChapterIds((current) => { const next = new Set(current); next.delete(item.id); return next }); onCreate(item.id) }}><Plus size={15} /></Button><Button variant="ghost" size="icon-sm" className="chapter-row-delete" aria-label={'删除章节：' + item.title} title="删除章节" onClick={() => onDeleteChapter(item)}><Trash2 size={15} /></Button></>}
          </span>
        </div>
        {children && <div className="chapter-children" id={'chapter-children-' + item.id} hidden={collapsed}>{renderBranch(item.id)}</div>}
      </div>
    })

  return <div className="content-wrap book-detail-page">
    <button className="back-link book-back-link" onClick={onBack}><ArrowLeft size={15} /> 所有书籍</button>
    <div className="book-detail-hero"><BookCover cover={book.cover} title={book.title} large /><div className="book-detail-info"><p className="page-eyebrow">知识书籍</p>{readOnly ? <h1 className="book-title-readonly">{book.title}</h1> : <input className="book-title-input" aria-label="书名" value={book.title} onChange={(event) => onUpdate({ title: event.target.value })} />}{readOnly ? (book.description && <p className="book-description-readonly">{book.description}</p>) : <textarea className="book-description-input" aria-label="书籍简介" value={book.description} onChange={(event) => onUpdate({ description: event.target.value })} />}<div className="book-detail-meta"><span>{book.chapters.length} 个章节</span><span>·</span><span>最近更新 {book.updatedAt}</span></div>{readOnly ? <div className="book-readonly-tags">{book.tags.map((tag) => <span className="tag-chip" key={tag}>#{tag}</span>)}</div> : <TagInput tags={book.tags} onAdd={onAddTag} />}</div></div>
    <div className="book-chapter-heading"><div><p className="page-eyebrow">目录</p><h2>章节</h2></div><div className="book-actions"><Button variant="outline" className="book-read-book" disabled={!book.chapters.length} onClick={onReadBook}><BookOpen size={15} /> {book.chapters.length ? hasReadingProgress ? '继续阅读' : '开始阅读' : '暂无章节'}</Button>{!readOnly && <><Button variant="ghost" size="icon-sm" className="book-detail-delete" aria-label="删除书籍" title="删除书籍" onClick={onDelete}><Trash2 size={15} /></Button><Button variant="outline" onClick={onSave}><Check size={15} /> 保存书籍</Button><Button onClick={() => onCreate()}><Plus size={15} /> 添加章节</Button></>}</div></div>
    {book.chapters.length ? <div className="chapter-list">{renderBranch(null)}</div> : <EmptyState title="这本书还没有章节" description={readOnly ? '这本知识书还没有可以阅读的章节。' : '点击章节标题旁的添加按钮，开始编写目录。'} />}
  </div>
}

function ChapterReaderPage({ book, chapter, onBack, onReadChapter }: { book: Book; chapter: Chapter; onBack: () => void; onReadChapter: (chapter: Chapter) => void }) {
  const [tocOpen, setTocOpen] = useState(false)
  const [fontSize, setFontSize] = useState(17)
  const orderedChapters = flattenChapterTree(book.chapters)
  const chapterIndex = Math.max(0, orderedChapters.findIndex((item) => item.chapter.id === chapter.id))
  const selectChapter = (item: Chapter) => {
    setTocOpen(false)
    onReadChapter(item)
    document.querySelector('.page-content')?.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const renderToc = () => orderedChapters.map(({ chapter: item, depth }, index) => <button type="button" key={item.id} className={'focused-reader-toc-item' + (item.id === chapter.id ? ' active' : '')} aria-current={item.id === chapter.id ? 'location' : undefined} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => selectChapter(item)}><span>{String(index + 1).padStart(2, '0')}</span><strong>{item.title}</strong></button>)
  const previous = orderedChapters[chapterIndex - 1]?.chapter
  const next = orderedChapters[chapterIndex + 1]?.chapter

  return <main className="focused-reader">
    <header className="focused-reader-toolbar"><button className="focused-reader-back" onClick={onBack}><ArrowLeft size={17} /><span>{book.title}</span></button><div className="focused-reader-toolbar-title"><BookOpen size={15} /><span>{chapter.title}</span></div><div className="focused-reader-tools"><div className="focused-reader-font" aria-label="正文字号"><button type="button" aria-label="缩小字号" disabled={fontSize <= 15} onClick={() => setFontSize((size) => Math.max(15, size - 1))}><Minus size={14} /></button><span>A</span><button type="button" aria-label="放大字号" disabled={fontSize >= 21} onClick={() => setFontSize((size) => Math.min(21, size + 1))}><Plus size={14} /></button></div><button type="button" className="focused-reader-toc-trigger" aria-label="打开目录" aria-expanded={tocOpen} onClick={() => setTocOpen(true)}><List size={19} /></button></div></header>
    <div className="focused-reader-layout">
      <aside className="focused-reader-toc" aria-label="章节目录"><div className="focused-reader-toc-heading"><span>正在阅读</span><strong>{book.title}</strong><small>{orderedChapters.length} 章</small></div><nav>{renderToc()}</nav></aside>
      <article className="focused-reader-main" style={{ '--focused-reader-size': `${fontSize}px` } as CSSProperties}>
        <header className="focused-reader-heading"><div className="focused-reader-kicker"><span>第 {String(chapterIndex + 1).padStart(2, '0')} 章</span><i />最近更新 {chapter.updatedAt}</div><h1>{chapter.title}</h1>{chapter.tags.length > 0 && <div className="focused-reader-tags">{chapter.tags.map((tag) => <span className="tag-chip" key={tag}>#{tag}</span>)}</div>}</header>
        <div className="focused-reader-content" dangerouslySetInnerHTML={{ __html: chapter.body }} />
        <div className="focused-reader-end"><span />本章结束<span /></div>
        <nav className="focused-reader-chapter-nav" aria-label="章节切换"><button type="button" disabled={!previous} onClick={() => previous && selectChapter(previous)}><ChevronLeft size={17} /><span><small>上一章</small><strong>{previous?.title || '已经是第一章'}</strong></span></button><button type="button" disabled={!next} onClick={() => next && selectChapter(next)}><span><small>下一章</small><strong>{next?.title || '已经是最后一章'}</strong></span><ChevronRight size={17} /></button></nav>
      </article>
      <aside className="focused-reader-progress"><strong>{String(chapterIndex + 1).padStart(2, '0')}<span> / {String(orderedChapters.length).padStart(2, '0')}</span></strong><div><span style={{ width: orderedChapters.length ? `${((chapterIndex + 1) / orderedChapters.length) * 100}%` : '0%' }} /></div><small>本书阅读进度</small><button type="button" onClick={() => setTocOpen(true)}>查看目录 <ArrowRight size={14} /></button></aside>
    </div>
    <nav className="focused-reader-mobile-nav" aria-label="章节切换"><button type="button" disabled={!previous} onClick={() => previous && selectChapter(previous)}><ChevronLeft size={18} /><span>上一章</span></button><span>{chapterIndex + 1} / {orderedChapters.length}</span><button type="button" disabled={!next} onClick={() => next && selectChapter(next)}><span>下一章</span><ChevronRight size={18} /></button></nav>
    {tocOpen && <div className="focused-reader-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setTocOpen(false) }}><section className="focused-reader-sheet" role="dialog" aria-modal="true" aria-label="章节目录"><div className="focused-reader-sheet-heading"><div><span>{book.title}</span><strong>章节目录</strong></div><button type="button" aria-label="关闭目录" onClick={() => setTocOpen(false)}><X size={19} /></button></div><nav>{renderToc()}</nav></section></div>}
  </main>
}

function SearchPage({ notes, books, chapters, query, onQuery, onNote, onBook, onChapter, onCommand, more, loadingMore, onMore }: { notes: Note[]; books: Book[]; chapters: { book: Book; chapter: Chapter }[]; query: string; onQuery: (value: string) => void; onNote: (note: Note) => void; onBook: (book: Book) => void; onChapter: (book: Book, chapter: Chapter) => void; onCommand: () => void; more: boolean; loadingMore: boolean; onMore: () => void }) {
  const total = notes.length + books.length + chapters.length
  return <div className="content-wrap search-page"><PageHeading eyebrow="跨内容查找" title="搜索知笺" description="同时搜索速记、书籍、章节和标签。" /><div className="search-box-large"><Search size={19} /><input autoFocus value={query} onChange={(event) => onQuery(event.target.value)} placeholder="试试搜索“写作”或“长期主义”" /><button className="search-command-hint" onClick={onCommand}><Command size={13} /> K</button></div><div className="search-hints"><span>试试</span>{['写作', '设计', '阅读', '观察'].map((item) => <button key={item} onClick={() => onQuery(item)}>{item}</button>)}</div><div className="search-results-head"><h2>{query ? '搜索结果' : '最近内容'}</h2><span>{total} 条内容</span></div>{total ? <div className="search-results">{notes.map((item) => <button className="search-result-row" key={item.id} onClick={() => onNote(item)}><span className="note-type-icon mint"><FileText size={16} /></span><span className="search-result-copy"><strong className="note-content-preview">{noteExcerpt(item)}</strong><span className="search-result-meta">笔记 · {item.tags.map((tag) => '#' + tag).join(' ')}</span></span><span className="search-result-date">{item.updatedAt}<ArrowRight size={14} /></span></button>)}{books.map((item) => <button className="search-result-row" key={item.id} onClick={() => onBook(item)}><span className="note-type-icon blue"><BookOpen size={16} /></span><span className="search-result-copy"><strong>{item.title}</strong><small>{item.description}</small><span className="search-result-meta">知识书 · {item.chapterCount} 个章节</span></span><span className="search-result-date">{item.updatedAt}<ArrowRight size={14} /></span></button>)}{chapters.map(({ book: parent, chapter: item }) => <button className="search-result-row" key={item.id} onClick={() => onChapter(parent, item)}><span className="note-type-icon coral"><FileText size={16} /></span><span className="search-result-copy"><strong>{item.title}</strong><small>{chapterExcerpt(item)}</small><span className="search-result-meta">{parent.title} · 章节</span></span><span className="search-result-date">{item.updatedAt}<ArrowRight size={14} /></span></button>)}</div> : <EmptyState title="没有找到结果" description="换一个关键词，或清除搜索后浏览内容。" action={<Button variant="outline" onClick={() => onQuery('')}>清除关键词</Button>} />}{more && <div className="list-load-more"><Button variant="outline" disabled={loadingMore} onClick={onMore}>{loadingMore ? '正在加载' : '继续搜索更多内容'}</Button></div>}<div className="search-note"><Command size={14} /><span>按 <kbd>⌘ K</kbd> 随时打开命令面板</span></div></div>
}

function TagsPage({ onNote, onBook, onChapter }: { onNote: (note: Note) => void; onBook: (book: Book) => void; onChapter: (book: Book, chapter: Chapter) => void }) {
  const [selected, setSelected] = useState<string | null>(null)
  const [notes, setNotes] = useState<Note[]>([])
  const [books, setBooks] = useState<Book[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  useEffect(() => {
    let active = true
    void api.loadCompleteWorkspace().then((workspace) => {
      if (!active) return
      setNotes(workspace.notes)
      setBooks(workspace.books)
      setStatus('ready')
    }).catch(() => { if (active) setStatus('error') })
    return () => { active = false }
  }, [])
  if (status === 'loading') return <main className="workspace-state"><span className="spinner" /> 正在加载标签</main>
  if (status === 'error') return <main className="workspace-state"><div className="workspace-state-panel"><h1>无法加载标签</h1><p>请检查本地服务后重试。</p></div></main>
  const items = [...notes.flatMap((note) => note.tags.map((tag) => ({ tag, title: noteExcerpt(note), detail: noteExcerpt(note), open: () => onNote(note), type: '笔记' }))), ...books.flatMap((book) => [...book.tags.map((tag) => ({ tag, title: book.title, detail: book.description, open: () => onBook(book), type: '书籍' })), ...book.chapters.flatMap((chapter) => chapter.tags.map((tag) => ({ tag, title: chapter.title, detail: book.title + ' · ' + chapterExcerpt(chapter), open: () => onChapter(book, chapter), type: '章节' })))])]
  const counts = Array.from(new Set(items.map((item) => item.tag))).map((tag) => ({ tag, count: items.filter((item) => item.tag === tag).length }))
  const selectedItems = items.filter((item) => item.tag === selected)
  return <div className="content-wrap tags-page"><PageHeading eyebrow="跨笔记与知识书整理" title="标签" description="把速记和章节按主题连在一起。" /><div className="tags-layout"><section className="tag-index"><div className="section-toolbar"><div><h2>所有标签</h2><span className="subtle-count">{counts.length} 个主题</span></div></div>{counts.length ? <div className="tag-index-list">{counts.map(({ tag, count }, index) => <button className={'tag-index-row' + (selected === tag ? ' selected' : '')} key={tag} onClick={() => setSelected(tag)}><span className={'tag-color tag-color-' + (index % 5)}><Hash size={14} /></span><strong>{tag}</strong><span>{count} 项</span><ArrowRight size={14} /></button>)}</div> : <EmptyState title="还没有标签" description="在笔记或章节中添加标签后，会显示在这里。" />}</section><section className="tag-detail">{selected ? <><div className="tag-detail-heading"><span className="tag-color tag-color-2"><Hash size={15} /></span><div><p className="page-eyebrow">标签内容</p><h2>{selected}</h2></div><span className="tag-detail-count">{selectedItems.length} 项内容</span></div><div className="tag-note-list">{selectedItems.map((item, index) => <button className="tag-note-row" key={item.type + item.title + index} onClick={item.open}><FileText size={16} /><span><strong>{item.title}</strong><small>{item.type} · {item.detail}</small></span><ArrowRight size={14} /></button>)}</div></> : <div className="tag-detail-empty"><span className="empty-icon"><Tag size={20} /></span><h3>选择一个标签</h3><p>查看关联的笔记与章节。</p></div>}</section></div></div>
}

function SettingsPage({ darkMode, compactMode, setCompactMode, landingPage, setLandingPage, noteCount, bookCount, chapterCount, lastBackupAt, tab, setTab, onExport, onImport, importError, onFile, importRef }: { darkMode: boolean; compactMode: boolean; setCompactMode: (value: boolean | ((current: boolean) => boolean)) => void; landingPage: LandingPage; setLandingPage: (value: LandingPage) => void; noteCount: number; bookCount: number; chapterCount: number; lastBackupAt: string; tab: 'general' | 'transfer'; setTab: (value: 'general' | 'transfer') => void; onExport: () => void; onImport: () => void; importError: string; onFile: (file?: File) => void; importRef: RefObject<HTMLInputElement | null> }) {
  const backupLabel = lastBackupAt
    ? new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(lastBackupAt))
    : '尚未导出'

  return <div className="content-wrap settings-page">
    <PageHeading eyebrow="个人空间" title="设置与迁移" description="管理阅读习惯，并备份或恢复你的本地内容。" />
    <div className="settings-tabs">
      <button className={tab === 'general' ? 'selected' : ''} onClick={() => setTab('general')}><Settings2 size={15} /> 偏好设置</button>
      <button className={tab === 'transfer' ? 'selected' : ''} onClick={() => setTab('transfer')}><ArrowDownToLine size={15} /> 数据与备份</button>
    </div>
    {tab === 'general' ? <div className="settings-section">
      <section className="settings-group">
        <div className="settings-section-heading"><h2>外观</h2><p>知笺会跟随设备的显示设置。</p></div>
        <Setting icon={<Monitor size={16} />} title="界面主题" detail={darkMode ? '系统当前使用深色模式。' : '系统当前使用浅色模式。'} trailing={<span className="format-pill">跟随系统</span>} />
        <Setting icon={<ListFilter size={16} />} title="紧凑列表" detail="缩小时间线间距，让一屏容纳更多内容。" trailing={<button className={'switch' + (compactMode ? ' on' : '')} role="switch" aria-checked={compactMode} onClick={() => setCompactMode((value) => !value)}><span /></button>} />
      </section>
      <section className="settings-group">
        <div className="settings-section-heading"><h2>启动与导航</h2><p>下次从应用首页进入时打开此页面；移动端首页固定为笔记。</p></div>
        <Setting icon={<LayoutGrid size={16} />} title="默认打开页面" detail="直接打开具体内容时仍会保留原来的目标页面。" trailing={<label className="settings-select-wrap"><span className="visually-hidden">默认打开页面</span><select value={landingPage} onChange={(event) => setLandingPage(event.target.value as LandingPage)}><option value="timeline">时间线</option><option value="notes">全部笔记</option><option value="life">生活记录</option></select><ChevronDown size={14} /></label>} />
      </section>
      <section className="settings-group">
        <div className="settings-section-heading"><h2>写作方式</h2><p>两种内容按用途分开保存。</p></div>
        <Setting icon={<FileText size={16} />} title="个人笔记" detail="纯文本，适合快速记录想法。" trailing={<span className="format-pill">纯文本</span>} />
        <Setting icon={<TextQuote size={16} />} title="知识书章节" detail="TipTap 富文本编辑，内容以 HTML 保存。" trailing={<span className="format-pill">富文本</span>} />
      </section>
    </div> : <div className="transfer-section">
      <div className="transfer-intro"><span className="transfer-icon"><Archive size={19} /></span><div><h2>本地内容备份</h2><p>导出的 JSON 包含笔记、书籍、章节、生活记录和已上传图片。</p></div></div>
      <div className="settings-data-summary" aria-label="当前内容数量">
        <div><span>笔记</span><strong>{noteCount}</strong></div>
        <div><span>知识书</span><strong>{bookCount}</strong></div>
        <div><span>章节</span><strong>{chapterCount}</strong></div>
      </div>
      <div className="settings-backup-status"><span><History size={15} /> 最近导出</span><strong>{backupLabel}</strong></div>
      <Transfer icon={<ArrowDownToLine size={18} />} title="导出备份" detail="下载完整 JSON 文件，建议定期保存到应用数据目录以外的位置。" action={<Button variant="outline" size="sm" onClick={onExport}><ArrowDownToLine size={14} /> 导出 JSON</Button>} />
      <Transfer icon={<Upload size={18} />} title="恢复备份" detail="导入会替换当前的笔记、书籍和生活记录。操作前请先导出当前内容。" action={<><Button size="sm" onClick={onImport}><Upload size={14} /> 选择备份文件</Button><input ref={importRef} className="visually-hidden" type="file" accept="application/json,.json" onChange={(event) => onFile(event.target.files?.[0])} />{importError && <p className="inline-error" role="alert">{importError}</p>}</>} />
    </div>}
  </div>
}
function Setting({ icon, title, detail, trailing }: { icon: ReactNode; title: string; detail: string; trailing: ReactNode }) { return <div className="setting-row"><span className="setting-icon">{icon}</span><span className="setting-copy"><strong>{title}</strong><small>{detail}</small></span>{trailing}</div> }
function Transfer({ icon, title, detail, action }: { icon: ReactNode; title: string; detail: string; action: ReactNode }) { return <div className="transfer-option"><span className="transfer-option-icon export">{icon}</span><div className="transfer-option-copy"><h3>{title}</h3><p>{detail}</p>{action}</div><span className="transfer-type">.JSON</span></div> }

function AppDialog({ state, onConfirm, onClose }: { state: AppDialogState | null; onConfirm: () => void; onClose: () => void }) {
  return <Dialog.Root open={state !== null} onOpenChange={(open) => { if (!open) onClose() }}>
    {state && <Dialog.Portal>
      <Dialog.Backdrop className="app-dialog-backdrop" />
      <Dialog.Popup className="app-dialog-popup">
        <form onSubmit={(event) => { event.preventDefault(); onConfirm() }}>
          <div className="app-dialog-heading">
            <span className={'app-dialog-icon' + (state.destructive ? ' destructive' : '')}>{state.destructive ? <Trash2 size={18} /> : <Tag size={18} />}</span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭弹窗" onClick={onClose}><X size={16} /></Button>
          </div>
          <Dialog.Title className="app-dialog-title">{state.title}</Dialog.Title>
          <Dialog.Description className="app-dialog-description">{state.description}</Dialog.Description>
          <div className="app-dialog-actions"><Button type="button" variant="outline" onClick={onClose}>{state.onDiscard ? '继续编辑' : '取消'}</Button>{state.onDiscard && <Button type="button" variant="destructive" onClick={state.onDiscard}>{state.discardLabel || '放弃'}</Button>}<Button type="submit" variant={state.destructive ? 'destructive' : 'default'}>{state.confirmLabel}</Button></div>
        </form>
      </Dialog.Popup>
    </Dialog.Portal>}
  </Dialog.Root>
}

function RestoreBackupDialog({ backup, busy, error, onConfirm, onClose }: {
  backup: Pick<WorkspaceBackup, 'notes' | 'books' | 'lifeRecords'> | null
  busy: boolean
  error: string
  onConfirm: () => void
  onClose: () => void
}) {
  const chapterCount = backup?.books.reduce((count, book) => count + (Array.isArray(book.chapters) ? book.chapters.length : 0), 0) ?? 0
  return <Dialog.Root open={backup !== null} onOpenChange={(open) => { if (!open && !busy) onClose() }}>
    {backup && <Dialog.Portal>
      <Dialog.Backdrop className="app-dialog-backdrop" />
      <Dialog.Popup className="app-dialog-popup restore-backup-dialog" aria-busy={busy}>
        <form onSubmit={(event) => { event.preventDefault(); onConfirm() }}>
          <div className="app-dialog-heading">
            <span className="app-dialog-icon destructive"><Archive size={18} /></span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="取消恢复" disabled={busy} onClick={onClose}><X size={16} /></Button>
          </div>
          <Dialog.Title className="app-dialog-title">确认恢复备份？</Dialog.Title>
          <Dialog.Description className="app-dialog-description">确认后会用备份内容替换当前数据，此操作无法撤销。</Dialog.Description>
          <div className="restore-backup-summary">
            <span><strong>{backup.notes.length}</strong> 条笔记</span>
            <span><strong>{backup.books.length}</strong> 本知识书</span>
            <span><strong>{chapterCount}</strong> 个章节</span>
            <span><strong>{backup.lifeRecords.length}</strong> 条生活记录</span>
          </div>
          <p className="restore-backup-warning">建议先导出当前内容。恢复过程中请保持页面打开。</p>
          {error && <p className="inline-error" role="alert">{error}</p>}
          <div className="app-dialog-actions">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
            <Button type="submit" variant="destructive" disabled={busy}>{busy ? <><span className="spinner" /> 正在恢复</> : '替换并恢复'}</Button>
          </div>
        </form>
      </Dialog.Popup>
    </Dialog.Portal>}
  </Dialog.Root>
}

export default App
