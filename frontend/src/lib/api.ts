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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api' + path, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json', ...init.headers } : init?.headers,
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
  async createChapter(bookId: string, chapter: Pick<Chapter, 'title' | 'body' | 'tags'>) {
    return toChapter(await request<ChapterRecord>(`/books/${encodeURIComponent(bookId)}/chapters`, { method: 'POST', body: chapterPayload(chapter) }))
  },
  async updateChapter(bookId: string, chapter: Chapter) {
    return toChapter(await request<ChapterRecord>(`/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(chapter.id)}`, { method: 'PUT', body: chapterPayload(chapter) }))
  },
  async exportWorkspace(): Promise<WorkspaceBackup> {
    const { notes, books } = await this.loadWorkspace()
    return { app: 'zhijian', version: 1, notes, books }
  },
  importWorkspace(backup: Pick<WorkspaceBackup, 'notes' | 'books'>) {
    return request<{ status: string }>('/import', {
      method: 'POST',
      body: JSON.stringify({ app: 'zhijian', version: 1, ...backup }),
    })
  },
}
