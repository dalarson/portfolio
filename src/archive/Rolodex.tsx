import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Badge, Slider, Text } from '@mantine/core'
import type { Card } from '../../api/src/model'
import { typeStyles } from './api'

type Entry = { key: string; type: Card['type'] } & ({ card: Card } | { card?: undefined; count: number })

interface Props {
  items: Card[]
  total: number
  initialId: string
  onOpen: (id: string) => void
  onCentre: (id: string) => void
}

const angle = 22
const reach = 4.2

function useMedia(query: string) {
  return useSyncExternalStore(notify => {
    const media = window.matchMedia(query)
    media.addEventListener('change', notify)
    return () => media.removeEventListener('change', notify)
  }, () => window.matchMedia(query).matches)
}

function tint(type: Card['type']) {
  const { color } = typeStyles[type]
  return {
    '--type-color': `var(--mantine-color-${color}-filled)`,
    '--type-tint': `var(--mantine-color-${color}-light)`,
    '--type-text': `var(--mantine-color-${color}-light-color)`,
  } as React.CSSProperties
}

function Face({ card }: { card: Card }) {
  return <>
    <span className="rolodex-meta">
      <span className="rolodex-type">{card.type}</span>
      <Badge size="xs" variant="light" color={card.status === 'published' ? 'green' : card.status === 'archived' ? 'gray' : 'dark'}>
        {card.status}
      </Badge>
    </span>
    <span className="rolodex-title">{card.title}</span>
    <span className="rolodex-summary">{card.summary}</span>
    <span className="rolodex-tags">
      {card.tags.slice(0, 3).map(tag => <span key={tag}>{tag}</span>)}
      {card.tags.length > 3 && <span>+{card.tags.length - 3}</span>}
    </span>
    <span className="rolodex-date">Updated {new Date(card.updatedAt).toLocaleDateString()}</span>
  </>
}

export default function Rolodex({ items, total, initialId, onOpen, onCentre }: Props) {
  const flat = useMedia('(prefers-reduced-motion: reduce), (max-width: 640px)')
  const entries = useMemo(() => {
    const list: Entry[] = []
    for (const card of items) {
      if (list.at(-1)?.type !== card.type) {
        list.push({ key: `divider-${card.type}`, type: card.type, count: items.filter(i => i.type === card.type).length })
      }
      list.push({ key: card.id, type: card.type, card })
    }
    return list
  }, [items])
  const dividers = entries.flatMap((entry, index) => entry.card ? [] : [{ ...entry, index }])
  const last = entries.length - 1

  const [start] = useState(() => {
    const found = entries.findIndex(entry => entry.key === initialId)
    return found < 0 ? Math.min(1, last) : found
  })
  const [position, setPosition] = useState(start)
  const [width, setWidth] = useState(1000)
  const stage = useRef<HTMLDivElement>(null)
  const motion = useRef({ at: start, target: start, frame: 0, settle: 0 })
  const drag = useRef<{ x: number; from: number; moved: boolean; speed: number; time: number } | null>(null)
  const suppressClick = useRef(false)

  const centre = Math.min(last, Math.max(0, Math.round(position)))
  const current = entries[centre]
  const cardWidth = Math.min(300, Math.max(200, width * 0.26))
  const radius = cardWidth / 2 / Math.tan(angle * Math.PI / 360) * 1.04

  const spin = useCallback((to: number, snap = true) => {
    const state = motion.current
    state.target = Math.min(last, Math.max(0, snap ? Math.round(to) : to))
    if (state.frame) return
    const step = () => {
      const gap = state.target - state.at
      if (Math.abs(gap) < 0.002) {
        state.at = state.target
        state.frame = 0
      } else {
        state.at += gap * 0.2
        state.frame = requestAnimationFrame(step)
      }
      setPosition(state.at)
    }
    state.frame = requestAnimationFrame(step)
  }, [last])

  useEffect(() => {
    const state = motion.current
    return () => {
      cancelAnimationFrame(state.frame)
      clearTimeout(state.settle)
      state.frame = 0
    }
  }, [])

  const centredId = current?.card?.id ?? ''
  useEffect(() => onCentre(centredId), [centredId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const element = stage.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(element)
    const wheel = (event: WheelEvent) => {
      const state = motion.current
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      const next = Math.min(last, Math.max(0, state.target + delta * (event.deltaMode === 1 ? 40 : 1) / 120))
      // At either end, let the page scroll instead.
      if (next === state.target) return
      event.preventDefault()
      spin(next, false)
      clearTimeout(state.settle)
      state.settle = window.setTimeout(() => spin(state.target), 140)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      element.removeEventListener('wheel', wheel)
    }
  }, [flat, last, spin])

  function jump(index: number) {
    if (flat) document.getElementById(`rolodex-${entries[index].key}`)?.scrollIntoView({ block: 'start' })
    else spin(index)
  }

  const tabs = <div className="rolodex-tabs" role="group" aria-label="Jump to type">
    {dividers.map(divider => <button key={divider.key} type="button" style={tint(divider.type)}
      aria-current={!flat && current?.type === divider.type ? 'true' : undefined} onClick={() => jump(divider.index)}>
      {typeStyles[divider.type].label} <span>{divider.count}</span>
    </button>)}
  </div>
  const capped = total > items.length &&
    <Text size="sm" c="dimmed">Showing the first {items.length} of {total} records. Narrow the search to reach the rest.</Text>

  if (flat) {
    return <div className="rolodex">
      {tabs}
      {capped}
      {dividers.map(divider => <section key={divider.key} id={`rolodex-${divider.key}`} style={tint(divider.type)}>
        <h2 className="rolodex-heading">{typeStyles[divider.type].label} <span>{divider.count}</span></h2>
        <div className="rolodex-list">
          {items.filter(card => card.type === divider.type).map(card =>
            <button key={card.id} type="button" className="rolodex-card" onClick={() => onOpen(card.id)}><Face card={card} /></button>)}
        </div>
      </section>)}
    </div>
  }

  const first = Math.max(0, Math.ceil(position - reach))
  const ordinal = entries.slice(0, centre + 1).filter(entry => entry.card).length
  const describe = (entry: Entry) => entry.card ? entry.card.title
    : `${typeStyles[entry.type].label}, ${entry.count} ${entry.count === 1 ? 'record' : 'records'}`

  return <div className="rolodex">
    {tabs}
    <div ref={stage} className="rolodex-stage" role="listbox" tabIndex={0} aria-label="Records"
      aria-activedescendant={current && `rolodex-${current.key}`}
      style={{ '--card-width': `${cardWidth}px` } as React.CSSProperties}
      onKeyDown={event => {
        const target = motion.current.target
        const moves: Record<string, number> = {
          ArrowLeft: target - 1, ArrowRight: target + 1, PageUp: target - 5, PageDown: target + 5, Home: 0, End: last,
        }
        if (event.key in moves) {
          event.preventDefault()
          spin(moves[event.key])
        } else if ((event.key === 'Enter' || event.key === ' ') && current?.card) {
          event.preventDefault()
          onOpen(current.card.id)
        }
      }}
      onPointerDown={event => {
        if (event.button !== 0) return
        drag.current = { x: event.clientX, from: motion.current.target, moved: false, speed: 0, time: event.timeStamp }
        suppressClick.current = false
      }}
      onPointerMove={event => {
        const state = drag.current
        if (!state) return
        const cards = (state.x - event.clientX) / (cardWidth * 0.9)
        if (!state.moved && Math.abs(state.x - event.clientX) < 6) return
        if (!state.moved) event.currentTarget.setPointerCapture(event.pointerId)
        const to = state.from + cards
        const elapsed = Math.max(1, event.timeStamp - state.time)
        state.speed = (to - motion.current.target) / elapsed
        state.time = event.timeStamp
        state.moved = true
        spin(to, false)
      }}
      onPointerUp={event => {
        const state = drag.current
        drag.current = null
        if (!state?.moved) return
        suppressClick.current = true
        // Let a flick carry the wheel a little further.
        const coast = event.timeStamp - state.time < 80 ? state.speed * 160 : 0
        spin(motion.current.target + coast)
      }}
      onPointerCancel={() => {
        if (drag.current?.moved) spin(motion.current.target)
        drag.current = null
      }}>
      <div className="rolodex-drum" style={{ transform: `translateZ(${-radius}px)` }}>
        {entries.slice(first, Math.floor(position + reach) + 1).map((entry, offset) => {
          const index = first + offset
          const distance = index - position
          return <div key={entry.key} id={`rolodex-${entry.key}`} role="option" aria-selected={index === centre}
            aria-label={describe(entry)} className={entry.card ? 'rolodex-card' : 'rolodex-card rolodex-divider'}
            style={{
              ...tint(entry.type),
              transform: `translateX(-50%) rotateY(${distance * angle}deg) translateZ(${radius}px)`,
              opacity: Math.min(1, Math.max(0, (reach - Math.abs(distance)) / 1.6)),
            }}
            onClick={() => {
              if (suppressClick.current) {
                suppressClick.current = false
                return
              }
              if (index === centre && entry.card) onOpen(entry.card.id)
              else spin(index)
            }}>
            {entry.card ? <Face card={entry.card} /> : <>
              <span className="rolodex-tab">{typeStyles[entry.type].label}</span>
              <span className="rolodex-count">{entry.count}</span>
              <span className="rolodex-summary">{entry.count === 1 ? 'record' : 'records'}</span>
            </>}
          </div>
        })}
      </div>
    </div>
    <Slider aria-label="Position in the archive" min={0} max={Math.max(1, last)} step={1} value={centre}
      disabled={!last} onChange={spin} label={value => entries[value] && describe(entries[value])} />
    <Text size="sm" c="dimmed" ta="center" mt="xs" aria-live="polite">
      {current?.card ? `Record ${ordinal} of ${items.length} · ` : ''}Scroll, drag or use the arrow keys. Select the centred card to open it.
    </Text>
    {capped}
  </div>
}
