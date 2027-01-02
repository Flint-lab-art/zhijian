import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Camera, ImagePlus, MapPin, Plus, Send, Trash2, X } from 'lucide-react'
import { Button } from './ui/button'
import { api } from '../lib/api'
import type { LifeRecord } from '../lib/api'
import './LifePage.css'

type DraftPhoto = { src: string; alt: string; file: File }

const monthLabel = (value: string) => new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long' }).format(new Date(value))
const localDateTimeInput = (value: Date) => {
  const local = new Date(value.getTime() - value.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}
const dateParts = (value: string) => {
  const date = new Date(value)
  return {
    day: new Intl.DateTimeFormat('zh-CN', { day: '2-digit' }).format(date),
    weekday: new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }).format(date),
    time: new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date),
  }
}

export default function LifePage({ composerOpen, onComposerOpenChange }: { composerOpen: boolean; onComposerOpenChange: (open: boolean) => void }) {
  const [records, setRecords] = useState<LifeRecord[]>([])
  const [nextCursor, setNextCursor] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState('')
  const [text, setText] = useState('')
  const [date, setDate] = useState(() => localDateTimeInput(new Date()))
  const [place, setPlace] = useState('')
  const [photos, setPhotos] = useState<DraftPhoto[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const photoURLs = useRef(new Set<string>())

  useEffect(() => {
    const previewURLs = photoURLs.current
    let active = true
    void api.listLifeRecords().then((page) => {
      if (!active) return
      setRecords(page.items)
      setNextCursor(page.nextCursor)
      setLoading(false)
    }).catch((reason: unknown) => {
      if (!active) return
      setLoadError(reason instanceof Error ? reason.message : '无法加载生活记录')
      setLoading(false)
    })
    return () => {
      active = false
      previewURLs.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  const grouped = useMemo(() => {
    const groups = new Map<string, LifeRecord[]>()
    for (const record of records) {
      const date = new Date(record.occurredAt)
      const key = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0')
      groups.set(key, [...(groups.get(key) ?? []), record])
    }
    return Array.from(groups.entries())
  }, [records])

  const releasePhoto = (photo: DraftPhoto) => {
    URL.revokeObjectURL(photo.src)
    photoURLs.current.delete(photo.src)
  }

  const addPhotos = (files: FileList | null) => {
    if (!files) return
    const picked = Array.from(files)
    const supported = picked.filter((file) => ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) && file.size <= 10 * 1024 * 1024)
    if (supported.length !== picked.length) setError('图片需为 JPG、PNG 或 WebP，且每张不超过 10 MB。')
    else setError('')
    const added = supported.map((file) => {
      const src = URL.createObjectURL(file)
      photoURLs.current.add(src)
      return { src, alt: file.name, file }
    })
    setPhotos((current) => [...current, ...added])
    if (fileInput.current) fileInput.current.value = ''
  }

  const publish = async () => {
    if (saving) return
    if (!text.trim() && photos.length === 0) {
      setError('写点文字或添加图片后再发布。')
      return
    }
    const createdAt = new Date(date)
    if (Number.isNaN(createdAt.getTime())) {
      setError('请选择有效的记录时间。')
      return
    }
    setSaving(true)
    setError('')
    const uploaded: string[] = []
    try {
      for (const photo of photos) {
        const result = await api.uploadLifeImage(photo.file)
        uploaded.push(result.url)
      }
      const record = await api.createLifeRecord({
        text: text.trim(),
        place: place.trim(),
        occurredAt: createdAt.toISOString(),
        photos: uploaded,
      })
      setRecords((current) => [...current, record].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)))
      photos.forEach(releasePhoto)
      setPhotos([])
      setText('')
      setPlace('')
      setDate(localDateTimeInput(new Date()))
      onComposerOpenChange(false)
    } catch (reason) {
      await Promise.all(uploaded.map((url) => api.deleteImage(url).catch(() => undefined)))
      setError(reason instanceof Error ? reason.message : '发布生活记录失败')
    } finally {
      setSaving(false)
    }
  }

  const deleteRecord = async (record: LifeRecord) => {
    if (deleting) return
    setDeleting(true)
    setMoreError('')
    try {
      await api.deleteLifeRecord(record.id)
      setRecords((current) => current.filter((item) => item.id !== record.id))
      setPendingDelete(null)
    } catch (reason) {
      setMoreError(reason instanceof Error ? reason.message : '删除生活记录失败')
    } finally {
      setDeleting(false)
    }
  }

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    setMoreError('')
    try {
      const page = await api.listLifeRecords(nextCursor)
      setRecords((current) => {
        const known = new Set(current.map((record) => record.id))
        return [...current, ...page.items.filter((record) => !known.has(record.id))]
      })
      setNextCursor(page.nextCursor)
    } catch (reason) {
      setMoreError(reason instanceof Error ? reason.message : '无法加载更早的记录')
    } finally {
      setLoadingMore(false)
    }
  }

  const retryFirstPage = async () => {
    setLoading(true)
    setLoadError('')
    try {
      const page = await api.listLifeRecords()
      setRecords(page.items)
      setNextCursor(page.nextCursor)
    } catch (reason) {
      setLoadError(reason instanceof Error ? reason.message : '无法加载生活记录')
    } finally {
      setLoading(false)
    }
  }

  return <div className="content-wrap life-page">
    <header className="life-heading">
      <div><p className="page-eyebrow">日常 · 此刻 · 回望</p><h1>生活记录</h1><p className="page-description">把生活留在发生的时间里。</p></div>
      {!window.matchMedia('(max-width: 700px)').matches && <Button onClick={() => { onComposerOpenChange(true); setError('') }}><Plus size={15} /> 记录此刻</Button>}
    </header>

    {composerOpen && <section className="life-composer" aria-label="新建生活记录">
      <div className="life-composer-top"><span className="life-composer-mark"><CalendarDays size={15} /></span><strong>记下这一刻</strong><button className="life-icon-button" aria-label="关闭" disabled={saving} onClick={() => { onComposerOpenChange(false); setError('') }}><X size={16} /></button></div>
      <textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="今天发生了什么？" rows={3} disabled={saving} />
      {photos.length > 0 && <div className="life-draft-photos">{photos.map((photo, index) => <div className="life-draft-photo" key={photo.src}><img src={photo.src} alt={photo.alt} /><button className="life-photo-remove" aria-label="移除图片" disabled={saving} onClick={() => { releasePhoto(photo); setPhotos((current) => current.filter((_, itemIndex) => itemIndex !== index)) }}><X size={13} /></button></div>)}</div>}
      <div className="life-composer-footer">
        <div className="life-composer-fields">
          <label className="life-date-field"><CalendarDays size={14} /><input aria-label="记录日期" type="datetime-local" value={date} onChange={(event) => setDate(event.target.value)} disabled={saving} /></label>
          <label className="life-place-field" htmlFor="life-place-input"><MapPin size={14} /><input id="life-place-input" value={place} onChange={(event) => setPlace(event.target.value)} placeholder="添加地点" disabled={saving} /></label>
          <button className="life-attach-button" disabled={saving} onClick={() => fileInput.current?.click()}><ImagePlus size={15} /><span>添加图片</span></button>
          <input ref={fileInput} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => addPhotos(event.currentTarget.files)} />
        </div>
        <Button size="sm" disabled={saving} onClick={() => void publish()}>{saving ? <><span className="spinner" /> 正在发布</> : <><Send size={14} /> 发布记录</>}</Button>
      </div>
      {error && <p className="life-form-error" role="alert">{error}</p>}
    </section>}

    <div className="life-layout">
      <aside className="life-month-rail" aria-label="按月份浏览">
        <p className="life-rail-label">时间索引</p>
        {grouped.map(([month]) => <a key={month} href={'#life-' + month} className="life-month-link"><span className="life-month-dot" />{monthLabel(month + '-01')}</a>)}
        {!loading && !loadError && !grouped.length && <span className="life-rail-empty">还没有月份</span>}
      </aside>

      <div className="life-stream" aria-live="polite">
        {loading ? <div className="life-loading" role="status"><span className="spinner" />正在加载生活记录</div>
          : loadError ? <div className="life-load-error" role="alert"><p>{loadError}</p><Button variant="outline" size="sm" onClick={() => void retryFirstPage()}>重试</Button></div>
            : !records.length ? <div className="life-empty"><span><Camera size={20} /></span><h2>生活还没开始记录</h2><p>写下一句话，或放进一张照片，留住今天。</p></div>
              : grouped.map(([month, items]) => <section className="life-month-group" id={'life-' + month} key={month}>
                <div className="life-month-heading"><span>{monthLabel(items[0].occurredAt)}</span><small>{items.length} 条记录</small></div>
                {items.map((record) => {
                  const parts = dateParts(record.occurredAt)
                  return <article className="life-record" key={record.id}>
                    <div className="life-record-date"><strong>{parts.day}</strong><span>{parts.weekday}</span><i>{parts.time}</i></div>
                    <div className="life-record-body">
                      <div className="life-record-meta">{record.place && <span><MapPin size={12} />{record.place}</span>}<span>{new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(new Date(record.occurredAt))}</span><button className="life-delete-button" aria-label="删除记录" title="删除记录" onClick={() => setPendingDelete(record.id)}><Trash2 size={13} /></button></div>
                      {record.text && <p className="life-record-text">{record.text}</p>}
                      {record.photos.map((photo, index) => <figure className="life-photo" key={photo.url}><img src={photo.url} alt={photo.alt || '生活记录图片'} loading="lazy" /><figcaption><span><Camera size={12} /> {record.photos.length > 1 ? `照片 ${index + 1} / ${record.photos.length}` : '生活片段'}</span></figcaption></figure>)}
                      {pendingDelete === record.id && <div className="life-delete-confirm"><span>删除这条生活记录？</span><Button variant="ghost" size="sm" disabled={deleting} onClick={() => setPendingDelete(null)}>取消</Button><Button variant="destructive" size="sm" disabled={deleting} onClick={() => void deleteRecord(record)}>{deleting ? '删除中' : '删除'}</Button></div>}
                    </div>
                  </article>
                })}
              </section>)}
        {moreError && <div className="life-load-error" role="alert"><p>{moreError}</p><Button variant="outline" size="sm" onClick={() => void loadMore()}>重试</Button></div>}
        {!loading && !loadError && records.length > 0 && (nextCursor ? <div className="life-load-more"><Button variant="outline" size="sm" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? <><span className="spinner" /> 正在加载</> : '查看更早记录'}</Button></div> : <div className="life-stream-end"><span /> 已经翻到最初的记录 <span /></div>)}
      </div>
    </div>
  </div>
}
