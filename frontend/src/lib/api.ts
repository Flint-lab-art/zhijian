export type Note = {
  id: string
  title: string
  body: string
  tags: string[]
  updatedAt: string
  updatedAtISO?: string
}

export type Chapter = {
  id: string
  parentId: string | null
  title: string
  body: string
  tags: string[]
  updatedAt: string
  updatedAtISO?: string
}

export type Book = {
  id: string
  title: string
  description: string
  cover: string
  tags: string[]
  updatedAt: string
  chapters: Chapter[]
  chapterCount?: number
  coverData?: string
}

export type LifePhoto = { url: string; alt: string; data?: string }
export type LifeRecord = { id: string; occurredAt: string; text: string; place: string; photos: LifePhoto[] }
export type LifeRecordPage = { items: LifeRecord[]; nextCursor?: string }

const maxImportPayloadBytes = 64 * 1024 * 1024

type NoteRecord = {
  id: number
  title: string
  body: string
  tags: string[] | null
  updated_at: string
}

type ChapterRecord = {
  id: number
  parent_id: number | null
  title: string
  content_html: string
  tags: string[] | null
  updated_at: string
}

type BookRecord = {
  id: number
  title: string
  description: string
  cover: string
  tags: string[] | null
  updated_at: string
  chapter_count?: number
  chapters?: ChapterRecord[] | null
}
type ListPage<T> = { items: T[]; total: number; chapter_total?: number }

export type WorkspaceBackup = {
  app: 'zhijian'
  version: 1
  notes: Note[]
  books: Book[]
  lifeRecords: LifeRecord[]
}

type TagRecord = { id: number; name: string }
type CoverUpload = { url: string; file_name: string; content_type: string; size: number }
type LifeRecordRow = { id: number; text: string; place: string; occurred_at: string; photos: string[]; created_at: string; updated_at: string }

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api' + path, {
    ...init,
    headers: init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json', ...init.headers } : init?.headers,
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(payload?.error || `请求失败 (${response.status})`)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

function displayTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function toNote(record: NoteRecord): Note {
  return { id: String(record.id), title: record.title || '', body: record.body, tags: record.tags ?? [], updatedAt: displayTime(record.updated_at), updatedAtISO: record.updated_at }
}

function toChapter(record: ChapterRecord): Chapter {
  return { id: String(record.id), parentId: record.parent_id == null ? null : String(record.parent_id), title: record.title, body: record.content_html, tags: record.tags ?? [], updatedAt: displayTime(record.updated_at), updatedAtISO: record.updated_at }
}

function toBook(record: BookRecord): Book {
  return {
    id: String(record.id), title: record.title, description: record.description, cover: record.cover || 'sage',
    tags: record.tags ?? [], updatedAt: displayTime(record.updated_at), chapters: (record.chapters ?? []).map(toChapter), chapterCount: record.chapter_count ?? record.chapters?.length ?? 0,
  }
}

function toLifeRecord(record: LifeRecordRow): LifeRecord {
  return { id: String(record.id), text: record.text, place: record.place, occurredAt: record.occurred_at, photos: (record.photos ?? []).map((url) => ({ url, alt: '生活记录图片' })) }
}

function readAsDataURL(blob: Blob) {
  const reader = new FileReader()
  return new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error || new Error('无法读取图片'))
    reader.readAsDataURL(blob)
  })
}

async function mapChapterImageSources(html: string, mapSource: (source: string) => Promise<string>) {
  const document = new DOMParser().parseFromString(html, 'text/html')
  for (const image of Array.from(document.body.querySelectorAll('img[src]'))) {
    const source = image.getAttribute('src')
    if (source) image.setAttribute('src', await mapSource(source))
  }
  return document.body.innerHTML
}

function imageExtension(contentType: string) {
  const extensionByType: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  }
  const extension = extensionByType[contentType.toLowerCase().split(';', 1)[0]]
  if (!extension) throw new Error('备份中的图片格式不受支持')
  return extension
}

function notePayload(note: Pick<Note, 'title' | 'body' | 'tags'>) {
  return JSON.stringify({ title: note.title, body: note.body, tags: note.tags })
}

function bookPayload(book: Pick<Book, 'title' | 'description' | 'cover' | 'tags'>) {
  return JSON.stringify({ title: book.title, description: book.description, cover: book.cover, tags: book.tags })
}

function chapterPayload(chapter: Pick<Chapter, 'title' | 'body' | 'tags' | 'parentId'>) {
  return JSON.stringify({ title: chapter.title, content_html: chapter.body, tags: chapter.tags, parent_id: chapter.parentId ? Number(chapter.parentId) : null })
}

export const api = {
  login(username: string, password: string) {
    return request<{ username: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) })
  },
  session() {
    return request<{ authenticated: boolean; username?: string }>('/auth/session')
  },
  logout() {
    return request<void>('/auth/logout', { method: 'POST' })
  },
  uploadCover(file: File) {
    const body = new FormData()
    body.append('file', file)
    return request<CoverUpload>('/uploads/covers', { method: 'POST', body })
  },
  uploadNoteImage(file: File) {
    const body = new FormData()
    body.append('file', file)
    return request<CoverUpload>('/uploads/notes', { method: 'POST', body })
  },
  uploadLifeImage(file: File) {
    const body = new FormData()
    body.append('file', file)
    return request<CoverUpload>('/uploads/life', { method: 'POST', body })
  },
  deleteImage(url: string) {
    return request<void>(url.replace(/^\/api/, ''), { method: 'DELETE' })
  },
  deleteCover(url: string) {
    return request<void>(url.replace(/^\/api/, ''), { method: 'DELETE' })
  },
  async listTags() {
    return request<TagRecord[]>('/tags')
  },
  async ensureTag(name: string) {
    return request<TagRecord>('/tags', { method: 'POST', body: JSON.stringify({ name }) })
  },
  async loadWorkspace() {
    const [notes, books] = await Promise.all([
      request<ListPage<NoteRecord>>('/notes?limit=50&offset=0'),
      request<ListPage<BookRecord>>('/books?limit=50&offset=0'),
    ])
    const detailedBooks = await Promise.all(books.items.map(async (book) => ({
      ...book,
      chapters: await request<ChapterRecord[]>(`/books/${book.id}/chapters`),
    })))
    return { notes: notes.items.map(toNote), books: detailedBooks.map(toBook), noteTotal: notes.total, bookTotal: books.total, chapterTotal: books.chapter_total ?? 0 }
  },
  async listNotesPage(offset: number, limit = 50) {
    const page = await request<ListPage<NoteRecord>>(`/notes?limit=${limit}&offset=${offset}`)
    return { items: page.items.map(toNote), total: page.total }
  },
  async listBooksPage(offset: number, limit = 50) {
    const page = await request<ListPage<BookRecord>>(`/books?limit=${limit}&offset=${offset}`)
    return { items: page.items.map(toBook), total: page.total }
  },
  async listChapters(bookId: string) {
    return (await request<ChapterRecord[]>(`/books/${encodeURIComponent(bookId)}/chapters`)).map(toChapter)
  },
  async loadCompleteWorkspace() {
    const notes: NoteRecord[] = []
    const books: BookRecord[] = []
    let noteTotal = 0
    let bookTotal = 0
    do {
      const page = await request<ListPage<NoteRecord>>(`/notes?limit=50&offset=${notes.length}`)
      notes.push(...page.items)
      noteTotal = page.total
    } while (notes.length < noteTotal)
    do {
      const page = await request<ListPage<BookRecord>>(`/books?limit=50&offset=${books.length}`)
      books.push(...page.items)
      bookTotal = page.total
    } while (books.length < bookTotal)
    const detailedBooks = await Promise.all(books.map(async (book) => ({
      ...book,
      chapters: await request<ChapterRecord[]>(`/books/${book.id}/chapters`),
    })))
    return { notes: notes.map(toNote), books: detailedBooks.map(toBook), noteTotal, bookTotal }
  },
  async listLifeRecords(cursor?: string, limit = 20): Promise<LifeRecordPage> {
    const params = new URLSearchParams({ limit: String(limit) })
    if (cursor) params.set('cursor', cursor)
    const page = await request<{ items: LifeRecordRow[]; next_cursor?: string }>('/life-records?' + params.toString())
    return { items: page.items.map(toLifeRecord), nextCursor: page.next_cursor }
  },
  async createLifeRecord(input: { text: string; place: string; occurredAt: string; photos: string[] }) {
    return toLifeRecord(await request<LifeRecordRow>('/life-records', {
      method: 'POST',
      body: JSON.stringify({ text: input.text, place: input.place, occurred_at: input.occurredAt, photos: input.photos }),
    }))
  },
  deleteLifeRecord(id: string) {
    return request<void>(`/life-records/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
  async createNote(note: Pick<Note, 'title' | 'body' | 'tags'>) {
    return toNote(await request<NoteRecord>('/notes', { method: 'POST', body: notePayload(note) }))
  },
  async updateNote(note: Note) {
    return toNote(await request<NoteRecord>(`/notes/${encodeURIComponent(note.id)}`, { method: 'PUT', body: notePayload(note) }))
  },
  deleteNote(id: string) {
    return request<void>(`/notes/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
  async createBook(book: Pick<Book, 'title' | 'description' | 'cover' | 'tags'>) {
    return toBook(await request<BookRecord>('/books', { method: 'POST', body: bookPayload(book) }))
  },
  async updateBook(book: Book) {
    return toBook(await request<BookRecord>(`/books/${encodeURIComponent(book.id)}`, { method: 'PUT', body: bookPayload(book) }))
  },
  deleteBook(id: string) {
    return request<void>(`/books/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
  async createChapter(bookId: string, chapter: Pick<Chapter, 'title' | 'body' | 'tags' | 'parentId'>) {
    return toChapter(await request<ChapterRecord>(`/books/${encodeURIComponent(bookId)}/chapters`, { method: 'POST', body: chapterPayload(chapter) }))
  },
  async updateChapter(bookId: string, chapter: Chapter) {
    return toChapter(await request<ChapterRecord>(`/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(chapter.id)}`, { method: 'PUT', body: chapterPayload(chapter) }))
  },
  deleteChapter(bookId: string, chapterId: string) {
    return request<void>(`/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(chapterId)}`, { method: 'DELETE' })
  },
  async exportWorkspace(): Promise<WorkspaceBackup> {
    const { notes, books } = await this.loadCompleteWorkspace()
    const archivedChapterImages = new Map<string, string>()
    const lifeRecords: LifeRecord[] = []
    let cursor: string | undefined
    do {
      const page = await this.listLifeRecords(cursor, 50)
      lifeRecords.push(...page.items)
      cursor = page.nextCursor
    } while (cursor)
    for (const record of lifeRecords) {
      for (const photo of record.photos) {
        const response = await fetch(photo.url)
        if (!response.ok) throw new Error('无法读取生活记录图片')
        photo.data = await readAsDataURL(await response.blob())
      }
    }
    const backupBooks: Book[] = []
    const backupNotes = notes.map(({ updatedAtISO: _updatedAtISO, ...note }) => note)
    for (const book of books) {
      const chapters = await Promise.all(book.chapters.map(async (chapter) => ({
        id: chapter.id, parentId: chapter.parentId, title: chapter.title, tags: chapter.tags, updatedAt: chapter.updatedAt,
        body: await mapChapterImageSources(chapter.body, async (source) => {
          let imageURL: URL
          try {
            imageURL = new URL(source, window.location.origin)
          } catch {
            return source
          }
          if (imageURL.origin !== window.location.origin || !imageURL.pathname.startsWith('/api/uploads/notes/')) return source
          const archived = archivedChapterImages.get(source)
          if (archived) return archived
          const response = await fetch(source)
          if (!response.ok) throw new Error('无法读取章节中的图片')
          const data = await readAsDataURL(await response.blob())
          archivedChapterImages.set(source, data)
          return data
        }),
      })))
      const { chapterCount: _chapterCount, ...backupBook } = book
      if (!book.cover.startsWith('/api/uploads/covers/')) {
        backupBooks.push({ ...backupBook, chapters })
        continue
      }
      const response = await fetch(book.cover)
      if (!response.ok) throw new Error('无法读取书籍封面：' + book.title)
      const blob = await response.blob()
      const coverData = await readAsDataURL(blob)
      backupBooks.push({ ...backupBook, chapters, coverData })
    }
    return { app: 'zhijian', version: 1, notes: backupNotes, books: backupBooks, lifeRecords }
  },
  async importWorkspace(backup: Pick<WorkspaceBackup, 'notes' | 'books' | 'lifeRecords'>) {
    const uploadedCovers: string[] = []
    const uploadedImages: string[] = []
    const restoredChapterImages = new Map<string, string>()
    try {
      const books: Book[] = []
      for (const { coverData, ...book } of backup.books) {
        if (!coverData) {
          books.push(book)
          continue
        }
        const response = await fetch(coverData)
        if (!response.ok) throw new Error('备份中的封面数据无法读取')
        const blob = await response.blob()
        const extension = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg'
        const cover = await this.uploadCover(new File([blob], 'cover.' + extension, { type: blob.type }))
        uploadedCovers.push(cover.url)
        books.push({ ...book, cover: cover.url })
      }
      for (const book of books) {
        book.chapters = await Promise.all(book.chapters.map(async (chapter) => ({
          ...chapter,
          body: await mapChapterImageSources(chapter.body, async (source) => {
            if (!source.startsWith('data:image/')) return source
            const restored = restoredChapterImages.get(source)
            if (restored) return restored
            const response = await fetch(source)
            if (!response.ok) throw new Error('备份中的章节图片无法读取')
            const blob = await response.blob()
            const extension = imageExtension(blob.type)
            const uploaded = await this.uploadNoteImage(new File([blob], 'chapter-image.' + extension, { type: blob.type }))
            uploadedImages.push(uploaded.url)
            restoredChapterImages.set(source, uploaded.url)
            return uploaded.url
          }),
        })))
      }
      const lifeRecords = []
      for (const record of backup.lifeRecords) {
        const photos: string[] = []
        for (const photo of record.photos) {
          if (!photo.data) throw new Error('备份中缺少生活记录图片数据')
          const response = await fetch(photo.data)
          if (!response.ok) throw new Error('备份中的生活记录图片无法读取')
          const blob = await response.blob()
          const extension = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg'
          const uploaded = await this.uploadLifeImage(new File([blob], 'life-photo.' + extension, { type: blob.type }))
          uploadedImages.push(uploaded.url)
          photos.push(uploaded.url)
        }
        lifeRecords.push({ text: record.text, place: record.place, occurred_at: record.occurredAt, photos })
      }
      const payload = JSON.stringify({ app: 'zhijian', version: 1, notes: backup.notes, books, life_records: lifeRecords })
      if (new Blob([payload]).size > maxImportPayloadBytes) throw new Error('备份数据超过 64 MiB 导入上限')
      return await request<{ status: string }>('/import', {
        method: 'POST',
        body: payload,
      })
    } catch (error) {
      await Promise.all(uploadedCovers.map((cover) => this.deleteCover(cover).catch(() => undefined)))
      await Promise.all(uploadedImages.map((url) => this.deleteImage(url).catch(() => undefined)))
      throw error
    }
  },
}
