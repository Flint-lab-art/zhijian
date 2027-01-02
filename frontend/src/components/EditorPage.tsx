import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Image from '@tiptap/extension-image'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import {
  ArrowLeft,
  Bold,
  BookOpen,
  Check,
  ChevronDown,
  Command,
  FileText,
  Heading2,
  Italic,
  List,
  Minus,
  Share2,
  TextQuote,
  Trash2,
  Upload,
} from 'lucide-react'
import { Button } from './ui/button'
import { TagInput } from './TagInput'

type EditorNote = {
  id: string
  title: string
  body: string
  tags: string[]
  updatedAt: string
  parentTitle: string
}

type EditorPageProps = {
  note: EditorNote
  onTitleChange: (title: string) => void
  onAddTag: (value: string) => Promise<void>
  onBodyChange: (body: string) => void
  onUploadImage: (file: File) => Promise<string>
  onBack: () => void
  onSave: () => void
  onDelete: () => void
}
type SlashMenuState = { from: number; to: number; top: number; left: number; query: string }
type SlashCommand =
  | { title: string; description: string; keywords: string[]; icon: ReactNode; run: () => void }
  | { title: string; description: string; keywords: string[]; icon: ReactNode; action: 'image-picker' }

function plainText(html: string) {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

export default function EditorPage({ note, onTitleChange, onAddTag, onBodyChange, onUploadImage, onBack, onSave, onDelete }: EditorPageProps) {
  const editorRef = useRef<Editor | null>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const slashKeyHandlerRef = useRef<(event: KeyboardEvent) => boolean>(() => false)
  const [imageUploading, setImageUploading] = useState(false)
  const [imageError, setImageError] = useState('')
  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)

  const refreshSlashMenu = (currentEditor: Editor) => {
    const { selection } = currentEditor.state
    if (!selection.empty || !selection.$from.parent.isTextblock) {
      setSlashMenu(null)
      return
    }
    const beforeCursor = selection.$from.parent.textBetween(0, selection.$from.parentOffset)
    const match = /\/([^\s/]*)$/.exec(beforeCursor)
    if (!match || (match.index > 0 && !/\s/.test(beforeCursor[match.index - 1]))) {
      setSlashMenu(null)
      return
    }
    const from = selection.from - match[0].length
    const cursor = currentEditor.view.coordsAtPos(selection.from)
    setSlashMenu({
      from,
      to: selection.from,
      query: match[1].toLowerCase(),
      top: Math.max(8, Math.min(cursor.bottom + 6, window.innerHeight - 320)),
      left: Math.max(8, Math.min(cursor.left, window.innerWidth - 296)),
    })
    setSlashIndex(0)
  }

  const uploadImages = async (files: File[]) => {
    setImageError('')
    setImageUploading(true)
    try {
      const urls = await Promise.all(files.map(onUploadImage))
      const activeEditor = editorRef.current
      if (!activeEditor) return
      activeEditor.chain().focus().insertContent(urls.map((src) => ({ type: 'image', attrs: { src } }))).run()
    } catch (error) {
      setImageError(error instanceof Error ? error.message : '图片上传失败')
    } finally {
      setImageUploading(false)
    }
  }

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] } }),
      Placeholder.configure({ placeholder: '从这里开始记录，输入 / 插入内容块……' }),
      Image.configure({ allowBase64: false }),
    ],
    content: note.body,
    immediatelyRender: false,
    onUpdate: ({ editor: currentEditor }) => {
      onBodyChange(currentEditor.getHTML())
      refreshSlashMenu(currentEditor)
    },
    onSelectionUpdate: ({ editor: currentEditor }) => refreshSlashMenu(currentEditor),
    editorProps: {
      handleKeyDown: (_view, event) => slashKeyHandlerRef.current(event),
      handlePaste: (_view, event) => {
        const itemFiles = Array.from(event.clipboardData?.items ?? [])
          .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
          .map((item) => item.getAsFile())
          .filter((file): file is File => file !== null)
        const files = itemFiles.length ? itemFiles : Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'))
        if (!files.length) return false
        event.preventDefault()
        void uploadImages(files)
        return true
      },
    },
  })
  useEffect(() => {
    editorRef.current = editor
    return () => { editorRef.current = null }
  }, [editor])
  const hasContent = Boolean(plainText(note.body) || /<img\b/i.test(note.body))
  const characterCount = Array.from(plainText(note.body)).length
  const slashCommands: SlashCommand[] = [
    { title: '标题 2', description: '插入二级标题', keywords: ['heading', 'h2', '标题'], icon: <Heading2 size={16} />, run: () => editor?.chain().focus().toggleHeading({ level: 2 }).run() },
    { title: '标题 3', description: '插入三级标题', keywords: ['heading', 'h3', '标题'], icon: <Heading2 size={16} />, run: () => editor?.chain().focus().toggleHeading({ level: 3 }).run() },
    { title: '项目列表', description: '创建无序列表', keywords: ['bullet', 'list', '列表'], icon: <List size={16} />, run: () => editor?.chain().focus().toggleBulletList().run() },
    { title: '编号列表', description: '创建有序列表', keywords: ['ordered', 'number', 'list', '列表'], icon: <List size={16} />, run: () => editor?.chain().focus().toggleOrderedList().run() },
    { title: '引用', description: '插入引用区块', keywords: ['quote', 'blockquote', '引用'], icon: <TextQuote size={16} />, run: () => editor?.chain().focus().toggleBlockquote().run() },
    { title: '代码块', description: '插入等宽代码区块', keywords: ['code', '代码'], icon: <FileText size={16} />, run: () => editor?.chain().focus().toggleCodeBlock().run() },
    { title: '分割线', description: '分隔内容区块', keywords: ['divider', 'line', '分割'], icon: <Minus size={16} />, run: () => editor?.chain().focus().setHorizontalRule().run() },
    { title: '图片', description: '上传并插入图片', keywords: ['image', 'picture', '图片'], icon: <Upload size={16} />, action: 'image-picker' },
  ]
  const visibleSlashCommands = slashCommands.filter((command) => {
    const query = slashMenu?.query.trim()
    return !query || (command.title + ' ' + command.keywords.join(' ')).toLowerCase().includes(query)
  })
  const runSlashCommand = (command: SlashCommand) => {
    if (!editor || !slashMenu) return
    editor.chain().focus().deleteRange({ from: slashMenu.from, to: slashMenu.to }).run()
    setSlashMenu(null)
    if ('action' in command && command.action === 'image-picker') {
      imageInputRef.current?.click()
      return
    }
    if ('run' in command) command.run()
  }
  const handleEditorKeyDown = (event: KeyboardEvent) => {
    if (!slashMenu || !visibleSlashCommands.length) {
      return false
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSlashIndex((index) => (index + 1) % visibleSlashCommands.length)
      return true
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSlashIndex((index) => (index + visibleSlashCommands.length - 1) % visibleSlashCommands.length)
      return true
    } else if (event.key === 'Enter') {
      event.preventDefault()
      runSlashCommand(visibleSlashCommands[slashIndex] ?? visibleSlashCommands[0])
      return true
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setSlashMenu(null)
      return true
    }
    return false
  }
  useEffect(() => {
    slashKeyHandlerRef.current = handleEditorKeyDown
  })
  const openSlashMenu = () => {
    if (!editor) return
    const position = editor.state.selection.from
    const cursor = editor.view.coordsAtPos(position)
    setSlashMenu({ from: position, to: position, query: '', top: Math.max(8, Math.min(cursor.bottom + 6, window.innerHeight - 320)), left: Math.max(8, Math.min(cursor.left, window.innerWidth - 296)) })
    setSlashIndex(0)
  }
  const chooseImageFile = (files: FileList | null) => {
    const images = Array.from(files ?? []).filter((file) => file.type.startsWith('image/'))
    if (images.length) void uploadImages(images)
    if (imageInputRef.current) imageInputRef.current.value = ''
  }

  return <div className="editor-page">
    <div className="editor-topline"><button className="back-link" onClick={onBack}><ArrowLeft size={15} /> 返回书籍</button><div className="editor-state"><span className="saved-dot" /> {note.updatedAt}</div><div className="editor-actions"><Button variant="outline" size="sm" onClick={() => navigator.clipboard?.writeText(editor?.getHTML() ?? '')}><Share2 size={14} /> 复制内容</Button><Button variant="ghost" size="icon-sm" className="note-delete-button" aria-label="删除章节" title="删除章节" onClick={onDelete}><Trash2 size={15} /></Button><Button size="sm" disabled={imageUploading || !note.title.trim() || !hasContent} onClick={onSave}>{imageUploading ? <><span className="spinner" /> 图片上传中</> : <><Check size={14} /> 保存</>}</Button></div></div>
    <div className="editor-paper"><div className="editor-meta"><button className="notebook-select" onClick={onBack}><BookOpen size={13} />{note.parentTitle}<ChevronDown size={13} /></button><span className="editor-meta-sep">/</span><span className="editor-meta-type">知识书章节</span></div>
      <input className="editor-title" value={note.title} onChange={(event) => onTitleChange(event.target.value)} aria-label="笔记标题" />
      <TagInput tags={note.tags} onAdd={onAddTag} />
      <div className="editor-toolbar"><div className="toolbar-group"><button className={editor?.isActive('bold') ? 'is-active' : ''} aria-label="粗体" title="粗体" onClick={() => editor?.chain().focus().toggleBold().run()}><Bold size={16} /></button><button className={editor?.isActive('italic') ? 'is-active' : ''} aria-label="斜体" title="斜体" onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic size={16} /></button><button className={editor?.isActive('heading', { level: 2 }) ? 'is-active' : ''} aria-label="二级标题" title="二级标题" onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}><Heading2 size={16} /></button><span className="toolbar-separator" /><button className={editor?.isActive('bulletList') ? 'is-active' : ''} aria-label="项目列表" title="项目列表" onClick={() => editor?.chain().focus().toggleBulletList().run()}><List size={17} /></button><button className={editor?.isActive('blockquote') ? 'is-active' : ''} aria-label="引用" title="引用" onClick={() => editor?.chain().focus().toggleBlockquote().run()}><TextQuote size={16} /></button></div><button type="button" className="slash-command-trigger" aria-label="插入内容块" title="插入内容块" onMouseDown={(event) => event.preventDefault()} onClick={openSlashMenu}><Command size={14} /><span>插入块</span><kbd>/</kbd></button></div>
      <EditorContent editor={editor} className="rich-editor" onBlur={() => setSlashMenu(null)} />
      <input ref={imageInputRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => chooseImageFile(event.currentTarget.files)} />
      <div className="editor-bottom"><span className={imageError ? 'editor-feedback editor-feedback-error' : 'editor-feedback'} role={imageError ? 'alert' : undefined}>{imageError || (!hasContent ? '添加文字或图片后才能保存' : `${characterCount} 字`)}</span><span className="editor-format-label"><FileText size={12} /> HTML</span></div>
    </div>
    {slashMenu && createPortal(<div className="slash-command-menu" style={{ top: slashMenu.top, left: slashMenu.left }} role="listbox" aria-label="插入内容块">
      <p className="slash-command-heading">插入内容块</p>
      {visibleSlashCommands.length ? visibleSlashCommands.map((command, index) => <button type="button" key={command.title} className={'slash-command-option' + (index === slashIndex ? ' selected' : '')} role="option" aria-selected={index === slashIndex} onMouseDown={(event) => event.preventDefault()} onClick={() => runSlashCommand(command)}>
        <span className="slash-command-icon">{command.icon}</span><span className="slash-command-copy"><strong>{command.title}</strong><small>{command.description}</small></span>
      </button>) : <p className="slash-command-empty">没有匹配的命令</p>}
    </div>, document.body)}
  </div>
}
