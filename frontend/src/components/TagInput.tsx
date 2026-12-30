import { useRef, useState } from 'react'
import { Hash, Plus, Tag } from 'lucide-react'
import { api } from '../lib/api'
import './TagInput.css'

export function TagInput({ tags, onAdd }: { tags: string[]; onAdd: (value: string) => Promise<void> }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [knownTags, setKnownTags] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  const loaded = useRef(false)

  const loadTags = async () => {
    setOpen(true)
    if (loaded.current) return
    loaded.current = true
    try {
      setKnownTags((await api.listTags()).map((tag) => tag.name))
    } catch {
      loaded.current = false
    }
  }

  const submit = async (submitted = value) => {
    const typedName = submitted.trim()
    const name = knownTags.find((tag) => tag.toLowerCase() === typedName.toLowerCase()) ?? typedName
    if (!name || pending) return
    if (tags.includes(name)) {
      setError('这个标签已经添加过了。')
      return
    }
    setPending(true)
    setError('')
    try {
      await onAdd(name)
      setValue('')
      setOpen(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '添加标签失败')
    } finally {
      setPending(false)
    }
  }

  const suggestions = knownTags.filter((tag) => !tags.includes(tag) && tag.toLowerCase().includes(value.trim().toLowerCase())).slice(0, 6)
  const exactMatch = suggestions.some((tag) => tag.toLowerCase() === value.trim().toLowerCase())

  return <div className="editor-tagline">
    {tags.map((tag) => <span className="tag-chip" key={tag}>#{tag}</span>)}
    <form className="tag-input-wrap" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <div className={'tag-input-form' + (open ? ' is-open' : '')}>
        <Tag size={13} aria-hidden="true" />
        <input aria-label="标签" aria-expanded={open} aria-controls="tag-suggestions" maxLength={100} value={value} disabled={pending} onFocus={() => void loadTags()} onChange={(event) => { setValue(event.target.value); setError(''); setOpen(true) }} onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false) }} placeholder="添加标签…" />
        {pending ? <span className="tag-input-spinner" aria-label="正在添加" /> : value.trim() && <button className="tag-input-submit" type="submit" aria-label="确认标签"><Plus size={13} /></button>}
      </div>
      {open && value.trim() && <div className="tag-suggestions" id="tag-suggestions" role="listbox" aria-label="标签建议">
        {suggestions.map((tag) => <button type="button" role="option" aria-selected="false" className="tag-suggestion" key={tag} onMouseDown={(event) => event.preventDefault()} onClick={() => void submit(tag)}><span className="tag-suggestion-mark"><Hash size={13} /></span><span>{tag}</span><small>已有标签</small></button>)}
        {!exactMatch && <button type="submit" className="tag-suggestion tag-suggestion-create"><span className="tag-suggestion-mark"><Plus size={13} /></span><span>创建“{value.trim()}”</span><small>回车</small></button>}
      </div>}
    </form>
    {error && <span className="tag-input-error" role="alert">{error}</span>}
  </div>
}
