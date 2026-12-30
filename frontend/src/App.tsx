import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { matchRoutes, useLocation, useNavigate } from 'react-router'
import { Dialog } from '@base-ui/react/dialog'
import {
  Archive, ArrowDownToLine, ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown,
  Command, FilePlus2, FileText, FolderOpen, Hash, LayoutGrid, ListFilter, LogOut,
  Menu, Moon, PanelLeftClose, Plus, Search, Settings2, Sparkles, Sun,
  Tag, TextQuote, Trash2, Upload, X,
} from 'lucide-react'
import { Button } from './components/ui/button'
import { TagInput } from './components/TagInput'
import { api } from './lib/api'
import type { Book, Chapter, Note, WorkspaceBackup } from './lib/api'
import './App.css'
import './BookCreatePage.css'

const ChapterEditor = lazy(() => import('./components/EditorPage'))
type Page = 'login' | 'timeline' | 'notes' | 'note' | 'books' | 'book-create' | 'book' | 'chapter' | 'search' | 'tags' | 'settings'
type AppDialogState = {
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  onConfirm: () => void
}
type BookCreateInput = { title: string; description: string; tags: string[]; coverFile: File | null }
type ChapterDraft = { bookId: string; chapter: Chapter }
const htmlText = (value: string) => value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const hasChapterContent = (value: string) => {
  const document = new DOMParser().parseFromString(value, 'text/html')
  return Boolean(document.body.textContent?.trim() || document.body.querySelector('img[src]'))
}
const noteExcerpt = (note: Note) => note.body.trim() || '空白笔记'
const chapterExcerpt = (chapter: Chapter) => htmlText(chapter.body).slice(0, 120) || '空白章节'

const routeConfig = [
  { path: '/', handle: { page: 'timeline' as Page } },
  { path: '/timeline', handle: { page: 'timeline' as Page } },
  { path: '/login', handle: { page: 'login' as Page } },
  { path: '/notes', handle: { page: 'notes' as Page } },
  { path: '/notes/:noteId', handle: { page: 'note' as Page } },
  { path: '/books', handle: { page: 'books' as Page } },
  { path: '/books/new', handle: { page: 'book-create' as Page } },
  { path: '/books/:bookId', handle: { page: 'book' as Page } },
  { path: '/books/:bookId/chapters/:chapterId', handle: { page: 'chapter' as Page } },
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
  const [books, setBooks] = useState<Book[]>([])
  const [chapterDraft, setChapterDraft] = useState<ChapterDraft | null>(null)
  const [bookCreateLoading, setBookCreateLoading] = useState(false)
  const [workspaceStatus, setWorkspaceStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [workspaceError, setWorkspaceError] = useState('')
  const [actionError, setActionError] = useState('')
  const [query, setQuery] = useState('')
  const [commandOpen, setCommandOpen] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [darkMode, setDarkMode] = useState(false)
  const [settingsTab, setSettingsTab] = useState<'general' | 'transfer'>('general')
  const [compactMode, setCompactMode] = useState(false)
  const [toast, setToast] = useState('')
  const [importError, setImportError] = useState('')
  const [dialog, setDialog] = useState<AppDialogState | null>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const toastTimer = useRef<number | undefined>(undefined)
  const location = useLocation()
  const routerNavigate = useNavigate()
  const route = routeFromPath(location.pathname)
  const page = route.page
  const note = route.noteId === 'new' ? noteDraft : notes.find((item) => item.id === route.noteId)
  const book = books.find((item) => item.id === route.bookId)
  const chapter = route.chapterId === 'new' && chapterDraft && chapterDraft.bookId === route.bookId
    ? chapterDraft.chapter
    : book?.chapters.find((item) => item.id === route.chapterId)
  const titles: Partial<Record<Page, string>> = { timeline: '时间线', notes: '我的笔记', books: '知识书架', 'book-create': '新建知识书', search: '搜索', tags: '标签', settings: '设置与迁移' }
  const title = page === 'note' ? '笔记' : page === 'book' ? book?.title || '知识书' : page === 'chapter' ? chapter?.title || '章节' : titles[page] || '知笺'

  const loadWorkspace = useCallback(async () => {
    try {
      const data = await api.loadWorkspace()
      setNotes(data.notes)
      setBooks(data.books)
      setWorkspaceError('')
      setWorkspaceStatus('ready')
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : '无法连接知笺服务')
      setWorkspaceStatus('error')
    }
  }, [])
  useEffect(() => {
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
  }, [loadWorkspace])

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
    return notes.filter((item) => !value || (item.body + ' ' + item.tags.join(' ')).toLowerCase().includes(value))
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
      if (page === 'note' && ((!note && route.noteId === 'new') || (route.noteId !== 'new' && !note))) routerNavigate('/notes', { replace: true })
      else if ((page === 'book' || page === 'chapter') && !book) routerNavigate('/books', { replace: true })
      else if (page === 'chapter' && book && !chapter) routerNavigate('/books/' + encodeURIComponent(book.id), { replace: true })
    }
  }, [authStatus, route.matched, route.noteId, page, location.pathname, location.search, location.hash, note, noteDraft, book, chapter, workspaceStatus, routerNavigate])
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
  const openChapter = (parent: Book, item: Chapter) => navigate('/books/' + encodeURIComponent(parent.id) + '/chapters/' + encodeURIComponent(item.id))
  const createNote = () => {
    setActionError('')
    setNoteDraft({ id: 'new', body: '', tags: [], updatedAt: '刚刚' })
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
      notify('书籍已创建')
      navigate('/books/' + encodeURIComponent(item.id))
    } catch (error) {
      if (uploadedCover) await api.deleteCover(uploadedCover).catch(() => undefined)
      setActionError(error instanceof Error ? error.message : '创建书籍失败')
    } finally {
      setBookCreateLoading(false)
    }
  }
  const createChapter = () => {
    if (!book) return
    setActionError('')
    const draft = chapterDraft?.bookId === book.id ? chapterDraft.chapter : {
      id: 'new',
      title: '第 ' + (book.chapters.length + 1) + ' 章',
      body: '<p></p>',
      tags: [],
      updatedAt: '刚刚',
    }
    setChapterDraft({ bookId: book.id, chapter: draft })
    navigate('/books/' + encodeURIComponent(book.id) + '/chapters/new')
  }
  const updateNote = (id: string, changes: Partial<Note>) => {
    if (id === 'new') {
      setNoteDraft((current) => current ? { ...current, ...changes, updatedAt: '刚刚' } : current)
      return
    }
    setNotes((current) => current.map((item) => item.id === id ? { ...item, ...changes, updatedAt: '刚刚' } : item))
  }
  const updateBook = (id: string, changes: Partial<Book>) => setBooks((current) => current.map((item) => item.id === id ? { ...item, ...changes, updatedAt: '刚刚' } : item))
  const updateChapter = (parentId: string, id: string, changes: Partial<Chapter>) => {
    if (id === 'new') {
      setChapterDraft((current) => current?.bookId === parentId ? { ...current, chapter: { ...current.chapter, ...changes, updatedAt: '刚刚' } } : current)
      return
    }
    setBooks((current) => current.map((parent) => parent.id === parentId ? { ...parent, updatedAt: '刚刚', chapters: parent.chapters.map((item) => item.id === id ? { ...item, ...changes, updatedAt: '刚刚' } : item) } : parent))
  }

  const saveNote = async (id: string) => {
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
        setNoteDraft(null)
      } else {
        setNotes((current) => current.map((item) => item.id === id ? saved : item))
      }
      notify('笔记已保存')
      navigate('/notes')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '保存笔记失败')
    }
  }

  const deleteNote = async (id: string) => {
    setActionError('')
    try {
      await api.deleteNote(id)
      setNotes((current) => current.filter((item) => item.id !== id))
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
      setBooks((current) => current.filter((item) => item.id !== id))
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
      setBooks((current) => current.map((item) => item.id === bookId
        ? { ...item, chapters: item.chapters.filter((entry) => entry.id !== chapterId) }
        : item))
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
      description: isDraft ? '当前章节内容尚未保存。' : '删除后无法恢复。',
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
      setBooks((current) => current.map((item) => item.id === id ? { ...saved, chapters: item.chapters } : item))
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
      setBooks((current) => current.map((item) => item.id === bookId ? { ...item, updatedAt: saved.updatedAt, chapters: chapterId === 'new' ? [...item.chapters, saved] : item.chapters.map((entry) => entry.id === chapterId ? saved : entry) } : item))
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
      await api.importWorkspace({ notes: data.notes, books: data.books })
      await loadWorkspace()
      notify('备份内容已导入')
    } catch (error) { setImportError(error instanceof Error ? error.message : '无法读取此文件') }
    finally { if (importRef.current) importRef.current.value = '' }
  }

  if (authStatus === 'checking') return <main className="workspace-state"><span className="spinner" /> 正在检查登录状态</main>
  if (authStatus === 'signed-out' && page !== 'login') return <main className="workspace-state"><span className="spinner" /> 正在前往登录页</main>
  if (authStatus === 'signed-in' && page === 'login') return <main className="workspace-state"><span className="spinner" /> 正在打开工作区</main>
  if (authStatus === 'signed-out') return <LoginPage darkMode={darkMode} toggleTheme={() => setDarkMode((value) => !value)} loading={loginLoading} error={loginError} onSubmit={submitLogin} />

  if (workspaceStatus === 'loading' || workspaceStatus === 'idle') return <main className="workspace-state"><span className="spinner" /> 正在连接本地知识库</main>
  if (workspaceStatus === 'error') return <main className="workspace-state"><div className="workspace-state-panel"><span className="workspace-error-icon"><X size={18} /></span><h1>无法连接知笺服务</h1><p>{workspaceError}</p><Button onClick={() => { setWorkspaceStatus('loading'); void loadWorkspace() }}>重新连接</Button></div></main>

  const matches = [...searchedNotes.slice(0, 3).map((item) => ({ key: item.id, icon: <FileText size={16} />, title: noteExcerpt(item), detail: item.tags.map((tag) => '#' + tag).join(' '), run: () => openNote(item) })), ...searchedBooks.slice(0, 2).map((item) => ({ key: item.id, icon: <BookOpen size={16} />, title: item.title, detail: item.chapters.length + ' 个章节 · ' + item.description, run: () => openBook(item) })), ...searchedChapters.slice(0, 2).map(({ book: parent, chapter: item }) => ({ key: item.id, icon: <FileText size={16} />, title: item.title, detail: parent.title + ' · ' + chapterExcerpt(item), run: () => openChapter(parent, item) }))]
  const runCommand = (action: () => void) => { action(); setQuery(''); setCommandOpen(false) }

  return <div className={'app-shell' + (compactMode ? ' compact-mode' : '') + (page === 'chapter' ? ' chapter-editor-shell' : '')}>
    {mobileNavOpen && <button className="mobile-scrim" aria-label="关闭导航" onClick={() => setMobileNavOpen(false)} />}
    <aside className={'sidebar' + (mobileNavOpen ? ' sidebar-open' : '')}>
      <div className="sidebar-head"><button className="brand-button" onClick={() => go('timeline')}><BrandMark /><span>知笺</span><ChevronDown size={14} className="brand-chevron" /></button><Button variant="ghost" size="icon-sm" className="mobile-close" aria-label="关闭导航" onClick={() => setMobileNavOpen(false)}><PanelLeftClose size={17} /></Button></div>
      <Button className="new-note-button" onClick={createNote}><Plus size={16} /> 快速记一条 <span className="shortcut">N</span></Button>
      <div className="sidebar-scroll">
        <div className="nav-group"><p className="nav-label">笔记</p><NavItem active={page === 'timeline'} icon={<LayoutGrid size={17} />} label="时间线" onClick={() => go('timeline')} /><NavItem active={page === 'notes' || page === 'note'} icon={<FileText size={17} />} label="全部笔记" count={notes.length} onClick={() => go('notes')} /></div>
        <div className="nav-group book-nav-group"><div className="nav-label-row"><p className="nav-label">知识书架</p><button className="tiny-action" aria-label="新建书籍" onClick={createBook}><Plus size={14} /></button></div><NavItem active={page === 'books' || page === 'book-create' || page === 'book' || page === 'chapter'} icon={<BookOpen size={17} />} label="所有书籍" count={books.length} onClick={() => go('books')} />{books.slice(0, 4).map((item) => <button className="nav-item notebook-item" key={item.id} onClick={() => openBook(item)}><span className={'book-nav-mark ' + (item.cover.startsWith('/api/uploads/covers/') ? 'image' : item.cover)} style={item.cover.startsWith('/api/uploads/covers/') ? { backgroundImage: 'url("' + item.cover + '")' } : undefined} /><span>{item.title}</span></button>)}</div>
        <div className="nav-group"><p className="nav-label">整理</p><NavItem active={page === 'search'} icon={<Search size={17} />} label="搜索" onClick={() => go('search')} /><NavItem active={page === 'tags'} icon={<Hash size={17} />} label="标签" count={allTags.length} onClick={() => go('tags')} /></div>
        <div className="nav-group"><p className="nav-label">管理</p><NavItem active={page === 'settings'} icon={<Settings2 size={17} />} label="设置与迁移" onClick={() => go('settings')} /></div>
      </div>
      <div className="sidebar-footer"><button className="profile-row" onClick={() => void signOut()}><span className="profile-avatar">{accountName.slice(0, 1) || '我'}</span><span className="profile-copy"><strong>{accountName}</strong><small>个人账户</small></span><LogOut size={15} /></button></div>
    </aside>
    <div className="app-main"><header className="topbar"><div className="topbar-leading"><Button variant="ghost" size="icon-sm" className="mobile-menu" aria-label="打开导航" onClick={() => setMobileNavOpen(true)}><Menu size={18} /></Button><span className="breadcrumbs"><span>知笺</span><span className="crumb-sep">/</span><strong>{title}</strong></span></div><div className="topbar-actions"><button className="global-search-trigger" onClick={() => { setCommandOpen(true); setQuery('') }}><Search size={15} /><span>搜索笔记、书籍或章节</span><kbd>⌘ K</kbd></button><span className="topbar-divider" /><Button variant="ghost" size="icon-sm" aria-label="切换主题" onClick={() => setDarkMode((value) => !value)}>{darkMode ? <Sun size={17} /> : <Moon size={17} />}</Button><button className="top-avatar" aria-label="退出登录" onClick={() => void signOut()}>{accountName.slice(0, 1) || '我'}</button></div></header>
      <main className="page-content">
        {actionError && <div className="api-error-banner" role="alert"><span>{actionError}</span><Button variant="ghost" size="icon-xs" aria-label="关闭错误提示" onClick={() => setActionError('')}><X size={14} /></Button></div>}
        {page === 'timeline' && <TimelinePage notes={notes} books={books} onOpen={openNote} onOpenChapter={openChapter} onCreate={createNote} />}
        {page === 'notes' && <NotesPage notes={searchedNotes} query={query} onQuery={setQuery} onOpen={openNote} onDelete={confirmDeleteNote} onCreate={createNote} />}
        {page === 'note' && note && <NoteEditorPage note={note} onBody={(value) => updateNote(note.id, { body: value })} onAddTag={(value) => addTag(value, note.tags, (tag) => updateNote(note.id, { tags: [...note.tags, tag] }))} onBack={() => go('notes')} onSave={() => void saveNote(note.id)} onDelete={() => confirmDeleteNote(note.id)} />}
        {page === 'books' && <BooksPage books={searchedBooks} query={query} onQuery={setQuery} onOpen={openBook} onDelete={confirmDeleteBook} onCreate={createBook} />}
        {page === 'book-create' && <BookCreatePage onBack={() => go('books')} onSubmit={submitBookCreate} isSubmitting={bookCreateLoading} />}
        {page === 'book' && book && <BookDetailPage book={book} onUpdate={(value) => updateBook(book.id, value)} onSave={() => void saveBook(book.id)} onDelete={() => confirmDeleteBook(book)} onAddTag={(value) => addTag(value, book.tags, (tag) => updateBook(book.id, { tags: [...book.tags, tag] }))} onChapter={(item) => openChapter(book, item)} onDeleteChapter={(item) => confirmDeleteChapter(book.id, item)} onCreate={createChapter} onBack={() => go('books')} />}
        {page === 'chapter' && book && chapter && <Suspense fallback={<EditorLoading />}><ChapterEditor key={chapter.id} note={{ id: chapter.id, title: chapter.title, body: chapter.body, tags: chapter.tags, updatedAt: chapter.updatedAt, parentTitle: book.title }} onTitleChange={(value) => updateChapter(book.id, chapter.id, { title: value })} onBodyChange={(value) => updateChapter(book.id, chapter.id, { body: value })} onAddTag={(value) => addTag(value, chapter.tags, (tag) => updateChapter(book.id, chapter.id, { tags: [...chapter.tags, tag] }))} onUploadImage={async (file) => (await api.uploadImage(file)).url} onBack={() => go('book')} onSave={() => void saveChapter(book.id, chapter.id)} onDelete={() => confirmDeleteChapter(book.id, chapter)} /></Suspense>}
        {page === 'search' && <SearchPage notes={searchedNotes} books={searchedBooks} chapters={searchedChapters} query={query} onQuery={setQuery} onNote={openNote} onBook={openBook} onChapter={openChapter} onCommand={() => setCommandOpen(true)} />}
        {page === 'tags' && <TagsPage notes={notes} books={books} onNote={openNote} onBook={openBook} onChapter={openChapter} />}
        {page === 'settings' && <SettingsPage darkMode={darkMode} setDarkMode={setDarkMode} compactMode={compactMode} setCompactMode={setCompactMode} tab={settingsTab} setTab={setSettingsTab} onExport={exportContent} onImport={() => importRef.current?.click()} importError={importError} onFile={(file) => void importContent(file)} importRef={importRef} />}
      </main>
    </div>
    {commandOpen && <div className="command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCommandOpen(false) }}><section className="command-dialog" role="dialog" aria-modal="true" aria-label="搜索与命令"><div className="command-input-row"><Search size={18} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索笔记、书籍和章节……" /><kbd>ESC</kbd><Button variant="ghost" size="icon-xs" aria-label="关闭" onClick={() => setCommandOpen(false)}><X size={15} /></Button></div><div className="command-results">{query.trim() ? <>{matches.length ? matches.map((item) => <button className="command-result" key={item.key} onClick={() => runCommand(item.run)}>{item.icon}<span><strong>{item.title}</strong><small>{item.detail}</small></span><ArrowRight size={14} /></button>) : <EmptyState title="没有匹配的内容" description="换个关键词，或新建一条笔记。" />}</> : <><p className="command-section-label">快速操作</p><button className="command-result" onClick={() => runCommand(createNote)}><FilePlus2 size={16} /><span><strong>快速记一条</strong><small>打开纯文本速记</small></span><kbd>N</kbd></button><button className="command-result" onClick={() => runCommand(createBook)}><BookOpen size={16} /><span><strong>新建知识书</strong><small>创建一本带章节目录的书</small></span><kbd>⌘ B</kbd></button><button className="command-result" onClick={() => runCommand(() => go('timeline'))}><LayoutGrid size={16} /><span><strong>回到时间线</strong><small>浏览最近笔记和章节</small></span><kbd>G H</kbd></button></>}</div><div className="command-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>↵</kbd> 打开</span><span><kbd>ESC</kbd> 关闭</span></div></section></div>}
    {toast && <div className="toast-message"><Check size={15} /> {toast}</div>}
    <AppDialog state={dialog} onConfirm={() => { dialog?.onConfirm(); setDialog(null) }} onClose={() => setDialog(null)} />
  </div>
}

function LoginPage({ darkMode, toggleTheme, loading, error, onSubmit }: { darkMode: boolean; toggleTheme: () => void; loading: boolean; error: string; onSubmit: (username: string, password: string) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  return <main className="login-screen"><section className="login-story"><div className="login-brand"><BrandMark /><span>知笺</span></div><div className="login-story-copy"><span className="eyebrow"><Sparkles size={14} /> 让想法有处安放</span><h1>把零散的灵感，<br />慢慢写成自己的知识。</h1><p>一个安静、清晰的个人笔记空间。</p></div><div className="story-foot"><span className="story-line" /> 先记下来，再慢慢整理。</div></section><section className="login-form-wrap"><div className="login-form-top"><Button variant="ghost" size="icon-sm" aria-label="切换主题" onClick={toggleTheme}>{darkMode ? <Sun size={16} /> : <Moon size={16} />}</Button></div><form className="login-form" onSubmit={(event) => { event.preventDefault(); onSubmit(username.trim(), password) }}><span className="form-kicker">个人知识库</span><h2>登录知笺</h2><label className="field-label" htmlFor="login-username">账号</label><input id="login-username" className="text-field" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required /><label className="field-label" htmlFor="login-password">密码</label><input id="login-password" className="text-field" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />{error && <p className="inline-error" role="alert">{error}</p>}<Button type="submit" className="login-submit" disabled={loading || !username.trim() || !password}>{loading ? <><span className="spinner" /> 正在验证</> : <>登录并进入 <ArrowRight size={16} /></>}</Button></form><div className="login-form-foot"><span>© 2026 知笺</span></div></section></main>
}

function BrandMark() { return <span className="brand-mark"><span /><span /><span /><span /></span> }
function NavItem({ active, icon, label, count, onClick }: { active: boolean; icon: ReactNode; label: string; count?: number; onClick: () => void }) { return <button className={'nav-item' + (active ? ' active' : '')} onClick={onClick}>{icon}<span>{label}</span>{count !== undefined && <span className="nav-count">{count}</span>}</button> }
function PageHeading({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description?: string; action?: ReactNode }) { return <div className="page-heading"><div>{eyebrow && <p className="page-eyebrow">{eyebrow}</p>}<h1>{title}</h1>{description && <p className="page-description">{description}</p>}</div>{action && <div className="heading-action">{action}</div>}</div> }
function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) { return <div className="empty-state"><span className="empty-icon"><FolderOpen size={21} /></span><h3>{title}</h3><p>{description}</p>{action}</div> }
function EditorLoading() { return <div className="editor-loading"><span /><span /><span /><span /></div> }

function TimelinePage({ notes, books, onOpen, onOpenChapter, onCreate }: { notes: Note[]; books: Book[]; onOpen: (note: Note) => void; onOpenChapter: (book: Book, chapter: Chapter) => void; onCreate: () => void }) {
  const [period, setPeriod] = useState<'全部' | '本周'>('全部')
  const noteRows = notes.map((item) => ({ id: item.id, title: noteExcerpt(item), excerpt: '', updatedAt: item.updatedAt, kind: '笔记', tags: item.tags, open: () => onOpen(item) }))
  const chapterRows = books.flatMap((parent) => parent.chapters.map((item) => ({ id: item.id, title: item.title, excerpt: chapterExcerpt(item), updatedAt: item.updatedAt, kind: parent.title, tags: item.tags, open: () => onOpenChapter(parent, item) })))
  const rows = [...noteRows, ...chapterRows].slice(0, period === '本周' ? 5 : 8)
  return <div className="content-wrap timeline-page"><PageHeading eyebrow="2026年 12月 30日 · 星期三" title="早上好，知夏" description="先记下今天的想法，再慢慢整理成知识。" action={<Button variant="outline" onClick={onCreate}><FilePlus2 size={15} /> 快速记一条</Button>} /><section className="overview-strip"><div className="overview-item"><span className="overview-icon mint"><FileText size={16} /></span><div><strong>{notes.length}</strong><small>条笔记</small></div></div><div className="overview-item"><span className="overview-icon blue"><BookOpen size={16} /></span><div><strong>{books.length}</strong><small>本知识书</small></div></div><div className="overview-item"><span className="overview-icon coral"><Tag size={16} /></span><div><strong>{new Set(notes.flatMap((item) => item.tags)).size}</strong><small>个笔记标签</small></div></div><div className="overview-note"><Sparkles size={15} /><span>好想法先记下来，再找时间整理。</span></div></section><div className="section-toolbar"><div><h2>最近活动</h2><span className="subtle-count">笔记与章节</span></div><div className="segment-control"><button className={period === '全部' ? 'selected' : ''} onClick={() => setPeriod('全部')}>全部</button><button className={period === '本周' ? 'selected' : ''} onClick={() => setPeriod('本周')}>本周</button></div></div>{rows.length ? <div className="timeline-list">{rows.map((item, index) => <button className={'timeline-row' + (item.kind === '笔记' ? ' timeline-row-note' : '')} key={item.kind + item.id} onClick={item.open}><span className={'timeline-marker ' + (item.kind === '笔记' ? 'mint' : 'blue')}>{item.kind === '笔记' ? <FileText size={15} /> : <BookOpen size={15} />}</span><span className="timeline-copy"><span className="timeline-meta">{index < 2 ? '今天' : '昨天'} <span className="meta-dot">·</span> {item.updatedAt} <span className="timeline-notebook">{item.kind}</span></span><strong>{item.title}</strong>{item.excerpt && <span className="timeline-excerpt">{item.excerpt}</span>}<span className="tag-row">{item.tags.map((tag) => <span className="tag-chip" key={tag}>#{tag}</span>)}</span></span><ArrowRight className="row-arrow" size={16} /></button>)}</div> : <EmptyState title="还没有内容" description="先快速记下一条想法。" action={<Button onClick={onCreate}><Plus size={15} /> 快速记一条</Button>} />}<div className="timeline-end"><span /> 今天的记录从这里开始 <span /></div></div>
}

function NotesPage({ notes, query, onQuery, onOpen, onDelete, onCreate }: { notes: Note[]; query: string; onQuery: (value: string) => void; onOpen: (note: Note) => void; onDelete: (id: string) => void; onCreate: () => void }) {
  return <div className="content-wrap notes-page"><PageHeading eyebrow="轻量记录，随时回看" title="我的笔记" description="不必先分类，把脑海里的想法记下来。" action={<Button onClick={onCreate}><Plus size={15} /> 快速记一条</Button>} /><div className="notes-controls notes-only-controls"><span className="list-summary"><FileText size={15} /> {notes.length} 条笔记</span><label className="inline-search"><Search size={15} /><input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="筛选笔记" /></label></div>{notes.length ? <div className="memo-list">{notes.map((item) => <div className="memo-row" key={item.id}><span className="memo-time">{item.updatedAt}</span><button className="memo-open" onClick={() => onOpen(item)} aria-label={'打开笔记：' + noteExcerpt(item)}><span className="memo-body"><span className="note-content-preview">{noteExcerpt(item)}</span><span className="tag-row">{item.tags.map((tag) => <span className="tag-chip" key={tag}>#{tag}</span>)}</span></span><ArrowRight size={15} /></button><Button variant="ghost" size="icon-sm" className="memo-delete-button" aria-label="删除笔记" title="删除笔记" onClick={() => onDelete(item.id)}><Trash2 size={15} /></Button></div>)}</div> : <EmptyState title={query ? '没有找到匹配笔记' : '还没有笔记'} description={query ? '试试其他关键词，或清除筛选。' : '先记下一条想法，整理可以稍后再做。'} action={query ? <Button variant="outline" onClick={() => onQuery('')}>清除筛选</Button> : <Button onClick={onCreate}><Plus size={15} /> 快速记一条</Button>} />}</div>
}

function NoteEditorPage({ note, onBody, onAddTag, onBack, onSave, onDelete }: { note: Note; onBody: (value: string) => void; onAddTag: (value: string) => Promise<void>; onBack: () => void; onSave: () => void; onDelete: () => void }) {
  return <div className="note-editor-page"><div className="note-editor-topline"><button className="back-link" onClick={onBack}><ArrowLeft size={15} /> 全部笔记</button><div className="editor-state"><span className="saved-dot" /> 纯文本速记</div><div className="editor-actions"><Button size="sm" onClick={onSave}><Check size={14} /> 完成</Button><Button variant="ghost" size="icon-sm" className="note-delete-button" aria-label="删除笔记" title="删除笔记" onClick={onDelete}><Trash2 size={16} /></Button></div></div><section className="memo-paper"><div className="memo-paper-meta"><FileText size={14} /><span>个人笔记</span><span>·</span><span>{note.updatedAt}</span></div><textarea autoFocus className="memo-textarea" aria-label="笔记正文" placeholder="写下此刻想到的事……" value={note.body} onChange={(event) => onBody(event.target.value)} /><div className="memo-editor-footer"><TagInput tags={note.tags} onAdd={onAddTag} /><span>{note.body.length} 字 · 纯文本</span></div></section></div>
}

function BooksPage({ books, query, onQuery, onOpen, onDelete, onCreate }: { books: Book[]; query: string; onQuery: (value: string) => void; onOpen: (book: Book) => void; onDelete: (book: Book) => void; onCreate: () => void }) {
  return <div className="content-wrap books-page"><PageHeading eyebrow="按主题编成一本本书" title="知识书架" description="把长期主题整理成有目录、可持续扩充的书。" action={<Button onClick={onCreate}><Plus size={15} /> 新建书籍</Button>} /><div className="books-toolbar"><span className="list-summary"><BookOpen size={15} /> {books.length} 本书</span><label className="inline-search"><Search size={15} /><input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="搜索书籍" /></label></div>{books.length ? <div className="books-grid">{books.map((item) => <article className="book-card" key={item.id}><button className="book-card-open" onClick={() => onOpen(item)} aria-label={'打开书籍：' + item.title}><BookCover cover={item.cover} title={item.title} /><span className="book-card-copy"><strong>{item.title}</strong><small>{item.description}</small><span>{item.chapters.length} 个章节 <i>·</i> 更新于 {item.updatedAt}</span></span><ArrowRight size={15} className="book-card-arrow" /></button><Button variant="ghost" size="icon-sm" className="book-card-delete" aria-label={'删除书籍：' + item.title} title="删除书籍" onClick={() => onDelete(item)}><Trash2 size={15} /></Button></article>)}</div> : <EmptyState title={query ? '没有找到书籍' : '书架还是空的'} description={query ? '试试其他书名，或清除搜索。' : '创建一本知识书，再按章节慢慢整理。'} action={query ? <Button variant="outline" onClick={() => onQuery('')}>清除搜索</Button> : <Button onClick={onCreate}><Plus size={15} /> 新建书籍</Button>} />}</div>
}

function BookCover({ cover, title, large = false }: { cover: string; title: string; large?: boolean }) {
  const uploaded = cover.startsWith('/api/uploads/covers/')
  return <span className={'book-cover' + (large ? ' book-cover-large' : '') + (uploaded ? ' book-cover-photo' : ' ' + cover)}>
    {uploaded && <img src={cover} alt="" loading={large ? 'eager' : 'lazy'} />}
    <span className="book-cover-spine" />
    {!uploaded && <BookOpen size={large ? 27 : 22} />}
    <span className="book-cover-name">{title}</span>
    <span className="book-cover-mark">知笺</span>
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

function BookDetailPage({ book, onUpdate, onSave, onDelete, onAddTag, onChapter, onDeleteChapter, onCreate, onBack }: { book: Book; onUpdate: (value: Partial<Book>) => void; onSave: () => void; onDelete: () => void; onAddTag: (value: string) => Promise<void>; onChapter: (chapter: Chapter) => void; onDeleteChapter: (chapter: Chapter) => void; onCreate: () => void; onBack: () => void }) {
  return <div className="content-wrap book-detail-page">
    <button className="back-link book-back-link" onClick={onBack}><ArrowLeft size={15} /> 所有书籍</button>
    <div className="book-detail-hero"><BookCover cover={book.cover} title={book.title} large /><div className="book-detail-info"><p className="page-eyebrow">知识书籍</p><input className="book-title-input" aria-label="书名" value={book.title} onChange={(event) => onUpdate({ title: event.target.value })} /><textarea className="book-description-input" aria-label="书籍简介" value={book.description} onChange={(event) => onUpdate({ description: event.target.value })} /><div className="book-detail-meta"><span>{book.chapters.length} 个章节</span><span>·</span><span>最近更新 {book.updatedAt}</span></div><TagInput tags={book.tags} onAdd={onAddTag} /></div></div>
    <div className="book-chapter-heading"><div><p className="page-eyebrow">目录</p><h2>章节</h2></div><div className="book-actions"><Button variant="ghost" size="icon-sm" className="book-detail-delete" aria-label="删除书籍" title="删除书籍" onClick={onDelete}><Trash2 size={15} /></Button><Button variant="outline" onClick={onSave}><Check size={15} /> 保存书籍</Button><Button onClick={onCreate}><Plus size={15} /> 添加章节</Button></div></div>
    {book.chapters.length ? <div className="chapter-list">{book.chapters.map((item, index) => <div className="chapter-row" key={item.id}>
      <button className="chapter-row-open" onClick={() => onChapter(item)}><span className="chapter-number">{String(index + 1).padStart(2, '0')}</span><span className="chapter-row-copy"><strong>{item.title}</strong><small>{chapterExcerpt(item)}</small><span>{item.tags.map((tag) => <i key={tag}>#{tag}</i>)}</span></span><span className="chapter-updated">{item.updatedAt}</span><ArrowRight size={15} /></button>
      <Button variant="ghost" size="icon-sm" className="chapter-row-delete" aria-label={'删除章节：' + item.title} title="删除章节" onClick={() => onDeleteChapter(item)}><Trash2 size={15} /></Button>
    </div>)}</div> : <EmptyState title="这本书还没有章节" description="添加第一章，再逐步搭出整本书的结构。" action={<Button onClick={onCreate}><Plus size={15} /> 添加章节</Button>} />}
  </div>
}

function SearchPage({ notes, books, chapters, query, onQuery, onNote, onBook, onChapter, onCommand }: { notes: Note[]; books: Book[]; chapters: { book: Book; chapter: Chapter }[]; query: string; onQuery: (value: string) => void; onNote: (note: Note) => void; onBook: (book: Book) => void; onChapter: (book: Book, chapter: Chapter) => void; onCommand: () => void }) {
  const total = notes.length + books.length + chapters.length
  return <div className="content-wrap search-page"><PageHeading eyebrow="跨内容查找" title="搜索知笺" description="同时搜索速记、书籍、章节和标签。" /><div className="search-box-large"><Search size={19} /><input autoFocus value={query} onChange={(event) => onQuery(event.target.value)} placeholder="试试搜索“写作”或“长期主义”" /><button className="search-command-hint" onClick={onCommand}><Command size={13} /> K</button></div><div className="search-hints"><span>试试</span>{['写作', '设计', '阅读', '观察'].map((item) => <button key={item} onClick={() => onQuery(item)}>{item}</button>)}</div><div className="search-results-head"><h2>{query ? '搜索结果' : '最近内容'}</h2><span>{total} 条内容</span></div>{total ? <div className="search-results">{notes.map((item) => <button className="search-result-row" key={item.id} onClick={() => onNote(item)}><span className="note-type-icon mint"><FileText size={16} /></span><span className="search-result-copy"><strong className="note-content-preview">{noteExcerpt(item)}</strong><span className="search-result-meta">笔记 · {item.tags.map((tag) => '#' + tag).join(' ')}</span></span><span className="search-result-date">{item.updatedAt}<ArrowRight size={14} /></span></button>)}{books.map((item) => <button className="search-result-row" key={item.id} onClick={() => onBook(item)}><span className="note-type-icon blue"><BookOpen size={16} /></span><span className="search-result-copy"><strong>{item.title}</strong><small>{item.description}</small><span className="search-result-meta">知识书 · {item.chapters.length} 个章节</span></span><span className="search-result-date">{item.updatedAt}<ArrowRight size={14} /></span></button>)}{chapters.map(({ book: parent, chapter: item }) => <button className="search-result-row" key={item.id} onClick={() => onChapter(parent, item)}><span className="note-type-icon coral"><FileText size={16} /></span><span className="search-result-copy"><strong>{item.title}</strong><small>{chapterExcerpt(item)}</small><span className="search-result-meta">{parent.title} · 章节</span></span><span className="search-result-date">{item.updatedAt}<ArrowRight size={14} /></span></button>)}</div> : <EmptyState title="没有找到结果" description="换一个关键词，或清除搜索后浏览内容。" action={<Button variant="outline" onClick={() => onQuery('')}>清除关键词</Button>} />}<div className="search-note"><Command size={14} /><span>按 <kbd>⌘ K</kbd> 随时打开命令面板</span></div></div>
}

function TagsPage({ notes, books, onNote, onBook, onChapter }: { notes: Note[]; books: Book[]; onNote: (note: Note) => void; onBook: (book: Book) => void; onChapter: (book: Book, chapter: Chapter) => void }) {
  const [selected, setSelected] = useState<string | null>(null)
  const items = [...notes.flatMap((note) => note.tags.map((tag) => ({ tag, title: noteExcerpt(note), detail: noteExcerpt(note), open: () => onNote(note), type: '笔记' }))), ...books.flatMap((book) => [...book.tags.map((tag) => ({ tag, title: book.title, detail: book.description, open: () => onBook(book), type: '书籍' })), ...book.chapters.flatMap((chapter) => chapter.tags.map((tag) => ({ tag, title: chapter.title, detail: book.title + ' · ' + chapterExcerpt(chapter), open: () => onChapter(book, chapter), type: '章节' })))])]
  const counts = Array.from(new Set(items.map((item) => item.tag))).map((tag) => ({ tag, count: items.filter((item) => item.tag === tag).length }))
  const selectedItems = items.filter((item) => item.tag === selected)
  return <div className="content-wrap tags-page"><PageHeading eyebrow="跨笔记与知识书整理" title="标签" description="把速记和章节按主题连在一起。" /><div className="tags-layout"><section className="tag-index"><div className="section-toolbar"><div><h2>所有标签</h2><span className="subtle-count">{counts.length} 个主题</span></div></div>{counts.length ? <div className="tag-index-list">{counts.map(({ tag, count }, index) => <button className={'tag-index-row' + (selected === tag ? ' selected' : '')} key={tag} onClick={() => setSelected(tag)}><span className={'tag-color tag-color-' + (index % 5)}><Hash size={14} /></span><strong>{tag}</strong><span>{count} 项</span><ArrowRight size={14} /></button>)}</div> : <EmptyState title="还没有标签" description="在笔记或章节中添加标签后，会显示在这里。" />}</section><section className="tag-detail">{selected ? <><div className="tag-detail-heading"><span className="tag-color tag-color-2"><Hash size={15} /></span><div><p className="page-eyebrow">标签内容</p><h2>{selected}</h2></div><span className="tag-detail-count">{selectedItems.length} 项内容</span></div><div className="tag-note-list">{selectedItems.map((item, index) => <button className="tag-note-row" key={item.type + item.title + index} onClick={item.open}><FileText size={16} /><span><strong>{item.title}</strong><small>{item.type} · {item.detail}</small></span><ArrowRight size={14} /></button>)}</div></> : <div className="tag-detail-empty"><span className="empty-icon"><Tag size={20} /></span><h3>选择一个标签</h3><p>查看关联的笔记与章节。</p></div>}</section></div></div>
}

function SettingsPage({ darkMode, setDarkMode, compactMode, setCompactMode, tab, setTab, onExport, onImport, importError, onFile, importRef }: { darkMode: boolean; setDarkMode: (value: boolean | ((current: boolean) => boolean)) => void; compactMode: boolean; setCompactMode: (value: boolean | ((current: boolean) => boolean)) => void; tab: 'general' | 'transfer'; setTab: (value: 'general' | 'transfer') => void; onExport: () => void; onImport: () => void; importError: string; onFile: (file?: File) => void; importRef: RefObject<HTMLInputElement | null> }) {
  return <div className="content-wrap settings-page"><PageHeading eyebrow="个人空间" title="设置与迁移" description="调整阅读体验，或管理笔记与知识书文件。" /><div className="settings-tabs"><button className={tab === 'general' ? 'selected' : ''} onClick={() => setTab('general')}><Settings2 size={15} /> 偏好设置</button><button className={tab === 'transfer' ? 'selected' : ''} onClick={() => setTab('transfer')}><ArrowDownToLine size={15} /> 导入与导出</button></div>{tab === 'general' ? <div className="settings-section"><div className="settings-section-heading"><h2>外观</h2><p>让阅读环境更适合你。</p></div><Setting icon={<Moon size={16} />} title="深色模式" detail="使用深色配色，适合低光环境。" trailing={<button className={'switch' + (darkMode ? ' on' : '')} role="switch" aria-checked={darkMode} onClick={() => setDarkMode((value) => !value)}><span /></button>} /><Setting icon={<ListFilter size={16} />} title="紧凑列表" detail="减少列表行间距，在一屏显示更多内容。" trailing={<button className={'switch' + (compactMode ? ' on' : '')} role="switch" aria-checked={compactMode} onClick={() => setCompactMode((value) => !value)}><span /></button>} /><div className="settings-section-heading editor-preferences"><h2>内容格式</h2><p>根据用途选择合适的写作方式。</p></div><Setting icon={<FileText size={16} />} title="个人笔记" detail="纯文本，适合快速记录。" trailing={<span className="format-pill">纯文本</span>} /><Setting icon={<TextQuote size={16} />} title="知识书章节" detail="富文本编辑，内容以 HTML 格式保存。" trailing={<span className="format-pill">富文本</span>} /></div> : <div className="transfer-section"><div className="transfer-intro"><span className="transfer-icon"><Archive size={19} /></span><div><h2>你的内容由你掌控</h2><p>笔记、知识书和章节一起导出，也可以从备份中恢复。</p></div></div><Transfer icon={<ArrowDownToLine size={18} />} title="导出内容" detail="导出笔记、章节、目录、标签和书籍封面，方便迁移与恢复。" action={<Button variant="outline" size="sm" onClick={onExport}><ArrowDownToLine size={14} /> 导出 JSON</Button>} /><Transfer icon={<Upload size={18} />} title="导入备份" detail="导入知笺 JSON 文件会替换数据库中的内容，请先导出备份。" action={<><Button size="sm" onClick={onImport}><Upload size={14} /> 选择文件</Button><input ref={importRef} className="visually-hidden" type="file" accept="application/json,.json" onChange={(event) => onFile(event.target.files?.[0])} />{importError && <p className="inline-error" role="alert">{importError}</p>}</>} /></div>}<div className="settings-footer"><span>知笺</span><span>偏好仅在当前会话生效</span></div></div>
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
          <div className="app-dialog-actions"><Button type="button" variant="outline" onClick={onClose}>取消</Button><Button type="submit" variant={state.destructive ? 'destructive' : 'default'}>{state.confirmLabel}</Button></div>
        </form>
      </Dialog.Popup>
    </Dialog.Portal>}
  </Dialog.Root>
}

export default App
