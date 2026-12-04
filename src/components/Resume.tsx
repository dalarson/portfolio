import { useEffect, useState } from 'react'
import { Document, Page, pdfjs } from 'react-pdf'
import { Alert, Button, Group, Loader, SegmentedControl, Stack, Title } from '@mantine/core'
import { IconDownload, IconAlertCircle } from '@tabler/icons-react'
import 'react-pdf/dist/Page/AnnotationLayer.css'
import 'react-pdf/dist/Page/TextLayer.css'

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString()

const RESUME_REPO = 'dalarson/resume'
const RAW_BASE = `https://raw.githubusercontent.com/${RESUME_REPO}/main/`
const LIST_URL = `https://api.github.com/repos/${RESUME_REPO}/contents/`
const FILE_PATTERN = /^resume-(.+)\.pdf$/i

interface ResumeEntry {
  file: string
  title: string
  url: string
}

// "resume-solutions-engineer.pdf" -> "Solutions Engineer"
function toTitle(file: string): string | null {
  const match = FILE_PATTERN.exec(file)
  if (!match) return null
  return match[1]
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

export default function Resume() {
  const [resumes, setResumes] = useState<ResumeEntry[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [numPages, setNumPages] = useState<number | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch(LIST_URL)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((items: { name: string; type: string }[]) => {
        if (cancelled) return
        const entries = items
          .filter((i) => i.type === 'file')
          .flatMap((i) => {
            const title = toTitle(i.name)
            return title ? [{ file: i.name, title, url: RAW_BASE + i.name }] : []
          })
          .sort((a, b) => a.title.localeCompare(b.title))
        if (entries.length === 0) throw new Error('no resumes')
        setResumes(entries)
        setSelected(entries[0].file)
      })
      .catch(() => !cancelled && setError(true))
    return () => {
      cancelled = true
    }
  }, [])

  const current = resumes?.find((r) => r.file === selected)
  const RESUME_URL = current?.url ?? `https://github.com/${RESUME_REPO}`

  // Cross-origin links ignore the `download` attribute, so fetch the file as a blob.
  const downloadResume = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!current) return
    e.preventDefault()
    try {
      const res = await fetch(current.url)
      if (!res.ok) throw new Error(String(res.status))
      const href = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = href
      a.download = current.file
      a.click()
      URL.revokeObjectURL(href)
    } catch {
      window.open(current.url, '_blank', 'noreferrer')
    }
  }

  const selectResume = (file: string | null) => {
    if (!file || file === selected) return
    setNumPages(null)
    setError(false)
    setSelected(file)
  }

  return (
    <div id="resume" style={{ width: '100%' }}>
      <Group justify="space-between" align="center" mb="xs">
        <Title order={3}>Resume</Title>
        <Button
          component="a"
          href={RESUME_URL}
          download={current?.file}
          onClick={downloadResume}
          target="_blank"
          rel="noreferrer"
          variant="light"
          size="xs"
          leftSection={<IconDownload size={14} />}
        >
          Download PDF
        </Button>
      </Group>

      {resumes && resumes.length > 1 && (
        <SegmentedControl
          mb="md"
          value={selected ?? ''}
          onChange={selectResume}
          data={resumes.map((r) => ({ value: r.file, label: r.title }))}
        />
      )}

      {error ? (
        <Alert
          icon={<IconAlertCircle size={16} />}
          title="Failed to load resume"
          color="red"
        >
          Could not fetch the resume. You can{' '}
          <a href={RESUME_URL} target="_blank" rel="noreferrer">
            download it directly
          </a>
          .
        </Alert>
      ) : !current ? (
        <Stack align="center" py="xl">
          <Loader />
        </Stack>
      ) : (
        <Document
          key={current.file}
          file={RESUME_URL}
          onLoadSuccess={({ numPages: n }) => setNumPages(n)}
          onLoadError={() => setError(true)}
          loading={
            <Stack align="center" py="xl">
              <Loader />
            </Stack>
          }
        >
          {numPages &&
            Array.from({ length: numPages }, (_, i) => (
              <Page
                key={i}
                pageNumber={i + 1}
                width={Math.min(window.innerWidth - 60, 900)}
              />
            ))}
        </Document>
      )}
    </div>
  )
}
