import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import {
  ArrowLeft,
  Bold,
  BookOpen,
  Check,
  ChevronDown,
  FileText,
  Heading2,
  Italic,
  List,
  Plus,
  Share2,
  TextQuote,
} from 'lucide-react'
import { Button } from './ui/button'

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
  onTagsChange: (tags: string[]) => void
  onBodyChange: (body: string) => void
  onBack: () => void
  onSave: () => void
}

function plainText(html: string) {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

export default function EditorPage({ note, onTitleChange, onTagsChange, onBodyChange, onBack, onSave }: EditorPageProps) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] } }),
      Placeholder.configure({ placeholder: '从这里开始记录……' }),
    ],
    content: note.body,
    immediatelyRender: false,
    onUpdate: ({ editor: currentEditor }) => onBodyChange(currentEditor.getHTML()),
  })

  return <div className="editor-page">
    <div className="editor-topline"><button className="back-link" onClick={onBack}><ArrowLeft size={15} /> 全部笔记</button><div className="editor-state"><span className="saved-dot" /> 本机知识库 <span className="editor-state-divider">·</span> {note.updatedAt}</div><div className="editor-actions"><Button variant="outline" size="sm" onClick={() => navigator.clipboard?.writeText(editor?.getHTML() ?? '')}><Share2 size={14} /> 复制内容</Button><Button size="sm" onClick={onSave}><Check size={14} /> 保存</Button></div></div>
    <div className="editor-paper"><div className="editor-meta"><button className="notebook-select" onClick={onBack}><BookOpen size={13} />{note.parentTitle}<ChevronDown size={13} /></button><span className="editor-meta-sep">/</span><span className="editor-meta-type">知识书章节</span></div>
      <input className="editor-title" value={note.title} onChange={(event) => onTitleChange(event.target.value)} aria-label="笔记标题" />
      <div className="editor-tagline">{note.tags.map((tag) => <span className="tag-chip" key={tag}><span aria-hidden="true">#</span>{tag}</span>)}<button className="add-tag" aria-label="添加标签" onClick={() => { const tag = window.prompt('输入标签名称')?.trim(); if (tag && !note.tags.includes(tag)) onTagsChange([...note.tags, tag]) }}><Plus size={14} /></button></div>
      <div className="editor-toolbar"><div className="toolbar-group"><button className={editor?.isActive('bold') ? 'is-active' : ''} aria-label="粗体" title="粗体" onClick={() => editor?.chain().focus().toggleBold().run()}><Bold size={16} /></button><button className={editor?.isActive('italic') ? 'is-active' : ''} aria-label="斜体" title="斜体" onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic size={16} /></button><button className={editor?.isActive('heading', { level: 2 }) ? 'is-active' : ''} aria-label="二级标题" title="二级标题" onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}><Heading2 size={16} /></button><span className="toolbar-separator" /><button className={editor?.isActive('bulletList') ? 'is-active' : ''} aria-label="项目列表" title="项目列表" onClick={() => editor?.chain().focus().toggleBulletList().run()}><List size={17} /></button><button className={editor?.isActive('blockquote') ? 'is-active' : ''} aria-label="引用" title="引用" onClick={() => editor?.chain().focus().toggleBlockquote().run()}><TextQuote size={16} /></button></div><span className="toolbar-format">富文本 · HTML</span></div>
      <EditorContent editor={editor} className="rich-editor" />
      <div className="editor-bottom"><span><span className="saved-dot" /> 保存到本机 SQLite 数据库</span><span>{plainText(note.body).length} 字</span><span className="editor-format-label"><FileText size={12} /> HTML</span></div>
    </div>
  </div>
}
