import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const note = {
  id: 1,
  title: 'Original title',
  body: 'Saved body',
  tags: ['writing'],
  updated_at: '2027-01-02T04:00:00Z',
}
const book = { id: 2, title: 'Field notes', description: 'Research', cover: 'sage', tags: [], updated_at: '2027-01-02T04:00:00Z' }
const chapter = { id: 5, parent_id: null, title: 'First page', content_html: '<p>Chapter body</p>', tags: [], updated_at: '2027-01-02T04:00:00Z' }

async function mockWorkspace(page: import('@playwright/test').Page, notes = [note], books = [book], onImport?: (payload: unknown) => void) {
  const chapters = new Map<number, typeof chapter[]>([[2, [chapter]]])
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/api/auth/session') return route.fulfill({ json: { authenticated: true, username: 'test' } })
    if (url.pathname === '/api/notes' && request.method() === 'GET') {
      const limit = Number(url.searchParams.get('limit') || notes.length || 50)
      const offset = Number(url.searchParams.get('offset') || 0)
      return route.fulfill({ json: { items: notes.slice(offset, offset + limit), total: notes.length } })
    }
    if (url.pathname === '/api/books' && request.method() === 'GET') {
      const limit = Number(url.searchParams.get('limit') || books.length || 50)
      const offset = Number(url.searchParams.get('offset') || 0)
      return route.fulfill({ json: { items: books.slice(offset, offset + limit).map((item) => ({ ...item, chapter_count: chapters.get(item.id)?.length ?? 0 })), total: books.length, chapter_total: Array.from(chapters.values()).flat().length } })
    }
    const chapterMatch = url.pathname.match(/^\/api\/books\/(\d+)\/chapters$/)
    if (chapterMatch) return route.fulfill({ json: chapters.get(Number(chapterMatch[1])) ?? [] })
    if (url.pathname === '/api/life-records') return route.fulfill({ json: { items: [], next_cursor: '' } })
    if (url.pathname === '/api/import' && request.method() === 'POST') {
      onImport?.(request.postDataJSON())
      return route.fulfill({ json: { status: 'imported' } })
    }
    if (url.pathname === '/api/notes/1' && request.method() === 'PUT') {
      const body = request.postDataJSON()
      return route.fulfill({ json: { ...note, ...body, updated_at: '2027-01-02T04:05:00Z' } })
    }
    if (url.pathname === '/api/tags') return route.fulfill({ json: [] })
    return route.fulfill({ status: 404, json: { error: 'Not mocked: ' + url.pathname } })
  })
}

test('note title and body save independently', async ({ page }) => {
  await mockWorkspace(page)
  await page.goto('/notes/1')
  await expect(page.getByRole('textbox', { name: '笔记标题' })).toHaveValue('Original title')
  await expect(page.getByRole('textbox', { name: '笔记正文' })).toHaveValue('Saved body')
  await page.getByRole('textbox', { name: '笔记标题' }).fill('Updated title')
  await page.getByRole('button', { name: '完成' }).click()
  await expect(page).toHaveURL(/\/notes$/)
  await page.getByRole('button', { name: /Updated title/ }).waitFor()
})

test('mobile shelf navigation opens a book', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockWorkspace(page)
  await page.goto('/timeline')
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '书架' }).click()
  await page.getByRole('button', { name: '打开书籍：Field notes' }).click()
  await expect(page.getByRole('textbox', { name: '书名' })).toHaveValue('Field notes')
})

test('timeline filters to the current week and sorts recent activity', async ({ page }) => {
  await page.clock.install({ time: new Date('2027-01-02T12:00:00+08:00') })
  await mockWorkspace(page, [
    { ...note, id: 3, title: 'Older note', updated_at: '2026-12-20T04:00:00Z' },
    { ...note, id: 4, title: 'Recent note', updated_at: '2027-01-02T04:00:00Z' },
  ], [])
  await page.goto('/timeline')
  await expect(page.locator('.timeline-row').first()).toContainText('Recent note')
  await page.getByRole('button', { name: '本周' }).click()
  await expect(page.locator('.timeline-row')).toHaveCount(1)
  await expect(page.locator('.timeline-row').first()).toContainText('Recent note')
})

test('exported backup omits UI metadata and restores note and chapter content', async ({ page }) => {
  let imported: unknown
  await mockWorkspace(page, [note], [book], (payload) => { imported = payload })
  await page.goto('/settings')
  await page.getByRole('button', { name: '数据与备份' }).click()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON' }).click()
  const download = await downloadPromise
  const backup = JSON.parse(await readFile(await download.path(), 'utf8')) as { notes: Record<string, unknown>[]; books: { chapterCount?: number; chapters: Record<string, unknown>[] }[] }
  expect(backup.notes[0]).toMatchObject({ title: note.title, body: note.body })
  expect(backup.notes[0]).not.toHaveProperty('updatedAtISO')
  expect(backup.books[0]).not.toHaveProperty('chapterCount')
  expect(backup.books[0].chapters[0]).not.toHaveProperty('updatedAtISO')
  await page.locator('input[type="file"]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })
  await page.getByRole('button', { name: '替换并恢复' }).click()
  await expect.poll(() => imported).toBeTruthy()
  expect(imported).toMatchObject({ notes: [{ title: note.title, body: note.body }], books: [{ chapters: [{ title: chapter.title, body: chapter.content_html }] }] })
})

test('backup export includes notes and books beyond the first page', async ({ page }) => {
  const manyNotes = Array.from({ length: 53 }, (_, index) => ({ ...note, id: index + 1, title: `Note ${index + 1}` }))
  const manyBooks = Array.from({ length: 52 }, (_, index) => ({ ...book, id: index + 1, title: `Book ${index + 1}` }))
  await mockWorkspace(page, manyNotes, manyBooks)
  await page.goto('/settings')
  await page.getByRole('button', { name: '数据与备份' }).click()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON' }).click()
  const download = await downloadPromise
  const backup = JSON.parse(await readFile(await download.path(), 'utf8')) as { notes: unknown[]; books: unknown[] }
  expect(backup.notes).toHaveLength(53)
  expect(backup.books).toHaveLength(52)
})

test('tag page and settings counts include records beyond the first page', async ({ page }) => {
  const manyNotes = Array.from({ length: 53 }, (_, index) => ({ ...note, id: index + 1, title: `Note ${index + 1}`, tags: ['complete'] }))
  const manyBooks = Array.from({ length: 52 }, (_, index) => ({ ...book, id: index + 1, title: `Book ${index + 1}` }))
  await mockWorkspace(page, manyNotes, manyBooks)
  await page.goto('/settings')
  await page.getByRole('button', { name: '数据与备份' }).click()
  await expect(page.locator('.settings-data-summary')).toContainText('53')
  await expect(page.locator('.settings-data-summary')).toContainText('52')
  await page.goto('/tags')
  await page.getByRole('button', { name: /complete/ }).click()
  await expect(page.locator('.tag-detail-count')).toHaveText('53 项内容')
})
