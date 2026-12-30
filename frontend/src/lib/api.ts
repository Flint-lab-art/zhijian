export type Note = {
  id: string
  body: string
  tags: string[]
  updatedAt: string
}

export type Chapter = {
  id: string
  title: string
  body: string
  tags: string[]
  updatedAt: string
}

export type Book = {
  id: string
  title: string
  description: string
  cover: string
  tags: string[]
  updatedAt: string
  chapters: Chapter[]
  coverData?: string
}

type NoteRecord = {
  id: number
  title: string
  body: string
  tags: string[] | null
  updated_at: string
}

type ChapterRecord = {
  id: number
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
  chapters: ChapterRecord[] | null
}

export type WorkspaceBackup = {
  app: 'zhijian'
  version: 1
  notes: Note[]
  books: Book[]
}

type TagRecord = { id: number; name: string }
type CoverUpload = { url: string; file_name: string; content_type: string; size: number }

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
  const body = [record.title, record.body].filter(Boolean).join('\n\n')
  return { id: String(record.id), body, tags: record.tags ?? [], updatedAt: displayTime(record.updated_at) }
}

function toChapter(record: ChapterRecord): Chapter {
  return { id: String(record.id), title: record.title, body: record.content_html, tags: record.tags ?? [], updatedAt: displayTime(record.updated_at) }
}

function toBook(record: BookRecord): Book {
  return {
    id: String(record.id), title: record.title, description: record.description, cover: record.cover || 'sage',
    tags: record.tags ?? [], updatedAt: displayTime(record.updated_at), chapters: (record.chapters ?? []).map(toChapter),
  }
}

function notePayload(note: Pick<Note, 'body' | 'tags'>) {
  return JSON.stringify({ body: note.body, tags: note.tags })
}

function bookPayload(book: Pick<Book, 'title' | 'description' | 'cover' | 'tags'>) {
  return JSON.stringify({ title: book.title, description: book.description, cover: book.cover, tags: book.tags })
}

function chapterPayload(chapter: Pick<Chapter, 'title' | 'body' | 'tags'>) {
  return JSON.stringify({ title: chapter.title, content_html: chapter.body, tags: chapter.tags })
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
  uploadImage(file: File) {
    const body = new FormData()
    body.append('file', file)
    return request<CoverUpload>('/uploads/images', { method: 'POST', body })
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
      request<NoteRecord[]>('/notes'),
      request<BookRecord[]>('/books'),
    ])
    return { notes: notes.map(toNote), books: books.map(toBook) }
  },
  async createNote(note: Pick<Note, 'body' | 'tags'>) {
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
  async createChapter(bookId: string, chapter: Pick<Chapter, 'title' | 'body' | 'tags'>) {
    return toChapter(await request<ChapterRecord>(`/books/${encodeURIComponent(bookId)}/chapters`, { method: 'POST', body: chapterPayload(chapter) }))
  },
  async updateChapter(bookId: string, chapter: Chapter) {
    return toChapter(await request<ChapterRecord>(`/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(chapter.id)}`, { method: 'PUT', body: chapterPayload(chapter) }))
  },
  deleteChapter(bookId: string, chapterId: string) {
    return request<void>(`/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(chapterId)}`, { method: 'DELETE' })
  },
  async exportWorkspace(): Promise<WorkspaceBackup> {
    const { notes, books } = await this.loadWorkspace()
    const backupBooks: Book[] = []
    for (const book of books) {
      if (!book.cover.startsWith('/api/uploads/covers/')) {
        backupBooks.push(book)
        continue
      }
      const response = await fetch(book.cover)
      if (!response.ok) throw new Error('无法读取书籍封面：' + book.title)
      const blob = await response.blob()
      const reader = new FileReader()
      const coverData = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error || new Error('无法读取书籍封面'))
        reader.readAsDataURL(blob)
      })
      backupBooks.push({ ...book, coverData })
    }
    return { app: 'zhijian', version: 1, notes, books: backupBooks }
  },
  async importWorkspace(backup: Pick<WorkspaceBackup, 'notes' | 'books'>) {
    const uploadedCovers: string[] = []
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
      return await request<{ status: string }>('/import', {
        method: 'POST',
        body: JSON.stringify({ app: 'zhijian', version: 1, notes: backup.notes, books }),
      })
    } catch (error) {
      await Promise.all(uploadedCovers.map((cover) => this.deleteCover(cover).catch(() => undefined)))
      throw error
    }
  },
}
