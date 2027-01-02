import { useMemo, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpen, CalendarDays, Check, FileText, ImagePlus, LayoutGrid, Moon, Plus,
  Search, Sun, Tag, X,
} from 'lucide-react'
import './MobilePreview.css'

type MobileTab = 'home' | 'notes' | 'life' | 'books'

const sampleNotes = [
  { title: '做减法，给重要的事留出完整时间', date: '今天 09:42', text: '把一天拆得太碎，反而没有时间真正思考。试试上午只留一个最重要的任务。', tags: ['工作方法', '思考'] },
  { title: '散步时想到的几个写作线索', date: '昨天 18:16', text: '从一个具体场景开始，再慢慢找到它和主题之间的关系。', tags: ['写作'] },
  { title: '读书摘记：注意力是一种选择', date: '周一 21:08', text: '记录不是为了保存一切，而是提醒自己哪些东西值得再次回来。', tags: ['阅读', '注意力'] },
]

const sampleBooks = [
  { title: '写作与表达', detail: '12 个章节 · 最近更新今天', color: 'sage', mark: '写' },
  { title: '产品观察手记', detail: '8 个章节 · 最近更新昨天', color: 'blue', mark: '观' },
  { title: '慢慢读完的书', detail: '5 个章节 · 最近更新周一', color: 'rose', mark: '读' },
]

const sampleChapters: Record<string, string[]> = {
  '写作与表达': ['从具体场景开始', '找到真正的问题', '删掉多余的解释', '让段落之间产生联系'],
  '产品观察手记': ['观察日常流程', '记录摩擦时刻', '从细节推测需求'],
  '慢慢读完的书': ['注意力是一种选择', '记忆与遗忘', '把想法带回生活'],
}

const tabs: { id: MobileTab; label: string; icon: typeof FileText }[] = [
  { id: 'home', label: '首页', icon: LayoutGrid },
  { id: 'notes', label: '笔记', icon: FileText },
  { id: 'life', label: '生活', icon: ImagePlus },
  { id: 'books', label: '书架', icon: BookOpen },
]

export default function MobilePreview() {
  const [tab, setTab] = useState<MobileTab>('home')
  const [darkMode, setDarkMode] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  const [createOpen, setCreateOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [toast, setToast] = useState('')
  const [readingBook, setReadingBook] = useState<string | null>(null)
  const [readingChapter, setReadingChapter] = useState<string | null>(null)
  const [today] = useState(() => new Date())
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const formatDate = (date: Date) => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(date)
  const greeting = today.getHours() < 11 ? '早上好' : today.getHours() < 14 ? '中午好' : today.getHours() < 18 ? '下午好' : '晚上好'
  const [notes, setNotes] = useState(sampleNotes)
  const visibleNotes = useMemo(() => notes.filter((note) => (note.title + note.text + note.tags.join(' ')).toLowerCase().includes(query.toLowerCase())), [notes, query])
  const pageTitle = tab === 'home' ? '知笺' : tabs.find((item) => item.id === tab)?.label

  const addSampleNote = () => {
    setNotes((items) => [{ title: '刚刚记下的一条想法', date: '刚刚', text: '内容稍后可以继续补充。', tags: [] }, ...items])
    setTab('notes')
    setCreateOpen(false)
    setToast('已创建本地样例笔记')
    window.setTimeout(() => setToast(''), 1800)
  }

  return <main className={'mobile-preview' + (darkMode ? ' dark' : '')}>
    <header className="mp-topbar">
      <div className="mp-brand"><span className="mp-brand-mark">笺</span><strong>{pageTitle}</strong></div>
      <div className="mp-top-actions">
        <button type="button" aria-label={searchOpen ? '关闭搜索' : '搜索'} onClick={() => { setSearchOpen((open) => !open); setQuery('') }}>{searchOpen ? <X size={20} /> : <Search size={20} />}</button>
        <button type="button" aria-label={darkMode ? '切换浅色模式' : '切换深色模式'} title={darkMode ? '切换浅色模式' : '切换深色模式'} onClick={() => setDarkMode((active) => !active)}>{darkMode ? <Sun size={19} /> : <Moon size={19} />}</button>
      </div>
    </header>

    {searchOpen && <label className="mp-search"><Search size={17} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索笔记和书籍" /><button type="button" aria-label="清除搜索" onClick={() => setQuery('')}><X size={16} /></button></label>}

    <section className="mp-content">
      {tab === 'home' && <>
        <div className="mp-greeting"><p>{new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(today)}</p><h1>{greeting}，今天想记点什么？</h1></div>
        <button type="button" className="mp-quick-capture" onClick={() => setCreateOpen(true)}><span className="mp-capture-icon"><Plus size={20} /></span><span><strong>写下一条想法</strong><small>先记下来，整理可以稍后再做</small></span><ArrowRight size={18} /></button>
        <div className="mp-section-heading"><div><h2>最近记录</h2><span>按最近更新时间排列</span></div><button type="button" onClick={() => setTab('notes')}>全部 <ArrowRight size={14} /></button></div>
        <div className="mp-note-list">{visibleNotes.slice(0, 3).map((note, index) => <NoteRow key={note.title + index} note={note} />)}</div>
        <div className="mp-section-heading mp-book-heading"><div><h2>继续整理</h2><span>你的知识书</span></div><button type="button" onClick={() => setTab('books')}>书架 <ArrowRight size={14} /></button></div>
        <div className="mp-book-strip">{sampleBooks.slice(0, 2).map((book) => <BookTile key={book.title} book={book} onOpen={() => { setReadingBook(book.title); setReadingChapter(null); setTab('books') }} />)}</div>
      </>}

      {tab === 'notes' && <>
        <div className="mp-page-intro"><p>轻量记录，随时回看</p><h1>我的笔记</h1><span>{visibleNotes.length} 条笔记</span></div>
        <div className="mp-note-list mp-full-list">{visibleNotes.map((note, index) => <NoteRow key={note.title + index} note={note} />)}</div>
      </>}

      {tab === 'life' && <>
        <div className="mp-page-intro"><p>把日常留在这里</p><h1>生活记录</h1><span>按时间慢慢回看</span></div>
        <div className="mp-day-label"><CalendarDays size={16} /><strong>今天</strong><span>{formatDate(today)}</span></div>
        <article className="mp-life-entry"><div className="mp-life-time">09:15 <span>上午</span></div><p>新的一年，从把节奏放慢一点开始。早上出门走了一圈，阳光很好。</p><div className="mp-life-photo"><ImagePlus size={20} /><span>照片预览区域</span></div><span className="mp-life-place">⌖ 家附近</span></article>
        <div className="mp-day-label mp-yesterday"><CalendarDays size={16} /><strong>昨天</strong><span>{formatDate(yesterday)}</span></div>
        <article className="mp-life-entry"><div className="mp-life-time">20:30 <span>晚上</span></div><p>整理了今年的几条笔记，留下来的比想象中更有用。</p></article>
      </>}

      {tab === 'books' && <>
        {readingBook ? <>
          <button type="button" className="mp-reader-back" onClick={() => { if (readingChapter) setReadingChapter(null); else setReadingBook(null) }}><ArrowLeft size={16} />{readingChapter ? readingBook : '知识书架'}</button>
          {readingChapter ? <article className="mp-reading-page"><p className="mp-reading-book-name">{readingBook}</p><h1>{readingChapter}</h1><p>好的表达通常从一个具体的时刻开始。先把当时看见、听见和感受到的细节留下来，再回头寻找它们之间的联系。</p><p>记录时不急着总结。让事实先站稳，观点才有地方落脚。删去不能帮助读者理解的部分，留下能推动想法向前的句子。</p><blockquote>先写清楚发生了什么，再写它为什么值得记住。</blockquote><p>写完之后可以隔一段时间再读一遍。重新阅读会带来距离，也会让真正重要的线索浮出来。</p></article> : <>
            <div className="mp-page-intro"><p>只读浏览</p><h1>{readingBook}</h1><span>{sampleChapters[readingBook]?.length ?? 0} 个章节</span></div>
            <div className="mp-chapter-list">{(sampleChapters[readingBook] ?? []).map((chapter, index) => <button key={chapter} type="button" className="mp-chapter-row" onClick={() => setReadingChapter(chapter)}><span>{String(index + 1).padStart(2, '0')}</span><strong>{chapter}</strong><ArrowRight size={16} /></button>)}</div>
          </>}
        </> : <>
          <div className="mp-page-intro"><p>长期主题，慢慢读</p><h1>知识书架</h1><span>{sampleBooks.length} 本知识书</span></div>
          <div className="mp-books-list">{sampleBooks.map((book) => <BookTile key={book.title} book={book} full onOpen={() => { setReadingBook(book.title); setReadingChapter(null) }} />)}</div>
        </>}
      </>}
    </section>

    <nav className="mp-bottom-nav" aria-label="主导航">
      {tabs.slice(0, 2).map((item) => <TabButton key={item.id} item={item} active={tab === item.id} onClick={() => setTab(item.id)} />)}
      <button type="button" className="mp-create" aria-label="新建记录" onClick={() => setCreateOpen(true)}><span><Plus size={22} /></span></button>
      {tabs.slice(2).map((item) => <TabButton key={item.id} item={item} active={tab === item.id} onClick={() => setTab(item.id)} />)}
    </nav>

    {createOpen && <div className="mp-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCreateOpen(false) }}><section className="mp-sheet" role="dialog" aria-modal="true" aria-labelledby="mp-sheet-title"><div className="mp-sheet-head"><div><p>快速开始</p><h2 id="mp-sheet-title">记下这一刻</h2></div><button type="button" aria-label="关闭" onClick={() => setCreateOpen(false)}><X size={20} /></button></div><button type="button" className="mp-create-option" onClick={addSampleNote}><span className="mp-option-icon note"><FileText size={19} /></span><span><strong>快速记笔记</strong><small>写下一句话或一个想法</small></span><ArrowRight size={17} /></button><button type="button" className="mp-create-option" onClick={() => { setTab('life'); setCreateOpen(false); setToast('已打开生活记录'); window.setTimeout(() => setToast(''), 1800) }}><span className="mp-option-icon life"><ImagePlus size={19} /></span><span><strong>记录生活</strong><small>添加文字、地点和照片</small></span><ArrowRight size={17} /></button></section></div>}
    {toast && <div className="mp-toast"><Check size={15} />{toast}</div>}
  </main>
}

function TabButton({ item, active, onClick }: { item: (typeof tabs)[number]; active: boolean; onClick: () => void }) {
  const Icon = item.icon
  return <button type="button" className={'mp-tab' + (active ? ' active' : '')} aria-current={active ? 'page' : undefined} onClick={onClick}><Icon size={20} /><span>{item.label}</span></button>
}

function NoteRow({ note }: { note: (typeof sampleNotes)[number] }) {
  return <article className="mp-note-row"><span className="mp-note-mark"><FileText size={17} /></span><div className="mp-note-copy"><div className="mp-note-meta">{note.date}</div><h3>{note.title}</h3><p>{note.text}</p><div className="mp-tags">{note.tags.map((tag) => <span key={tag}><Tag size={11} />{tag}</span>)}</div></div></article>
}

function BookTile({ book, full = false, onOpen }: { book: (typeof sampleBooks)[number]; full?: boolean; onOpen: () => void }) {
  return <button type="button" className={'mp-book-tile ' + book.color + (full ? ' full' : '')} onClick={onOpen}><span className="mp-book-cover"><span>{book.mark}</span></span><span className="mp-book-copy"><strong>{book.title}</strong><small>{book.detail}</small></span>{full && <ArrowRight size={17} />}</button>
}
