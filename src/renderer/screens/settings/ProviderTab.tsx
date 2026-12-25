// Which AI provider to use, its API key, server address (custom only), model and effort.
// Keys go straight to the main process; the renderer never gets a saved key back, only its status.

import { useEffect, useMemo, useState } from 'react'
import type { ConnectionTestResult } from '../../../shared/ipc'
import { PROVIDERS, type Effort, type ModelInfo, type ProviderId, type ProviderMeta } from '../../../shared/types'
import { useApp } from '../../app/data'
import { Button, Callout, Card, Field, inputClass, useAction } from '../../ui/kit'
import { CheckIcon } from '../../ui/icons'
import { useSaveSettings } from './shared'

/** Model lists fetched this session, per provider (they don't change often). */
const modelCache: Partial<Record<ProviderId, ModelInfo[]>> = {}

export function ProviderTab() {
  const { settings } = useApp()
  const save = useSaveSettings()
  const meta = PROVIDERS.find((p) => p.id === settings.activeProvider)!
  const choose = useAction((id: ProviderId) => save({ activeProvider: id }))

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="mb-1 font-semibold">Provider</h2>
        <p className="mb-4 text-[13px] text-muted">You pay the provider directly with your own account. Screenshots go only to the provider you pick here.</p>
        <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Provider">
          {PROVIDERS.map((p) => {
            const on = p.id === meta.id
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => !on && void choose.run(p.id)}
                className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition-colors ${
                  on ? 'border-pointer bg-pointer-soft/40 ring-1 ring-pointer' : 'border-line hover:border-muted/50 hover:bg-sunken'
                }`}
              >
                <span className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-[1.5px] ${on ? 'border-pointer' : 'border-line'}`}>
                  {on && <span className="size-2 rounded-full bg-pointer" />}
                </span>
                <span>
                  <span className="block font-medium">{p.label}</span>
                  {p.note && <span className="mt-0.5 block text-[13px] text-muted">{p.note}</span>}
                </span>
              </button>
            )
          })}
        </div>
        {choose.error && <p className="mt-3 text-[13px] text-danger">{choose.error}</p>}
      </Card>

      {/* Remount per provider so typed-but-unsaved values never carry over to another provider. */}
      <ProviderDetails key={meta.id} meta={meta} />
    </div>
  )
}

function ProviderDetails({ meta }: { meta: ProviderMeta }) {
  const { settings } = useApp()
  const p = settings.providers[meta.id]
  const [models, setModels] = useState<ModelInfo[] | undefined>(modelCache[meta.id])
  const [test, setTest] = useState<ConnectionTestResult>()

  const gotModels = (list: ModelInfo[]): void => {
    modelCache[meta.id] = list
    setModels(list)
  }

  return (
    <Card className="p-5">
      <h2 className="mb-4 font-semibold">{meta.label}</h2>
      <div className="divide-y divide-line-soft">
        {meta.baseUrlEditable && <AddressField meta={meta} />}
        <KeyField meta={meta} onModels={gotModels} />
        <ModelField meta={meta} models={models} />
        <EffortField meta={meta} effort={p.effort ?? ''} />
        <Field label="Connection" hint="Checks the saved key and lists the models it can use.">
          <TestButton
            meta={meta}
            onResult={(r) => {
              setTest(r)
              if (r.ok) gotModels(r.models)
            }}
          />
          {test && (
            <div className="mt-3">
              {test.ok ? (
                <Callout tone="ok">
                  Connected. {test.models.length} {test.models.length === 1 ? 'model' : 'models'} available.
                </Callout>
              ) : (
                <Callout tone="danger">{test.message}</Callout>
              )}
            </div>
          )}
        </Field>
      </div>
    </Card>
  )
}

function TestButton({ meta, onResult }: { meta: ProviderMeta; onResult: (r: ConnectionTestResult) => void }) {
  const { keys, settings } = useApp()
  const key = keys.keys.find((k) => k.provider === meta.id)
  const ready = (!meta.keyRequired || (key?.hasKey && !key.unreadable)) && (!meta.baseUrlEditable || !!settings.providers[meta.id].baseUrl)
  const t = useAction(async () => onResult(await window.agent.testConnection({ provider: meta.id })))
  return (
    <div>
      <Button onClick={() => void t.run()} busy={t.busy} disabled={!ready}>
        Test connection
      </Button>
      {!ready && <p className="mt-1.5 text-[13px] text-muted">{meta.baseUrlEditable && !settings.providers[meta.id].baseUrl ? 'Save the server address first.' : 'Save a key first.'}</p>}
      {t.error && <p className="mt-1.5 text-[13px] text-danger">{t.error}</p>}
    </div>
  )
}

function AddressField({ meta }: { meta: ProviderMeta }) {
  const { settings } = useApp()
  const save = useSaveSettings()
  const saved = settings.providers[meta.id].baseUrl ?? ''
  const [text, setText] = useState(saved)
  const s = useAction(() => save({ providers: { [meta.id]: { baseUrl: text.trim() || null } } }))
  const dirty = text.trim() !== saved
  return (
    <Field label="Server address" hint="Must end with the API path, e.g. http://localhost:1234/v1. Plain http works only for this computer." htmlFor="base-url">
      <div className="flex gap-2">
        <input
          id="base-url"
          className={inputClass}
          value={text}
          spellCheck={false}
          placeholder="https://openrouter.ai/api/v1"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && dirty && void s.run()}
        />
        <Button onClick={() => void s.run()} busy={s.busy} disabled={!dirty}>
          Save
        </Button>
      </div>
      {s.error && <p className="mt-1.5 text-[13px] text-danger">{s.error}</p>}
    </Field>
  )
}

function KeyField({ meta, onModels }: { meta: ProviderMeta; onModels: (m: ModelInfo[]) => void }) {
  const { keys, refreshKeys } = useApp()
  const status = keys.keys.find((k) => k.provider === meta.id)
  const [editing, setEditing] = useState(!status?.hasKey || !!status.unreadable)
  const [value, setValue] = useState('')
  const [failed, setFailed] = useState<string>()
  const [saved, setSaved] = useState<string>()

  const storeKey = async (): Promise<void> => {
    await window.agent.setKey(meta.id, value)
    await refreshKeys()
    setValue('')
    setFailed(undefined)
    setEditing(false)
  }

  // Check the key with the provider first, so a typo is caught before it's saved.
  const checkAndSave = useAction(async () => {
    setFailed(undefined)
    setSaved(undefined)
    const r = await window.agent.testConnection({ provider: meta.id, apiKey: value })
    if (!r.ok) {
      setFailed(r.message)
      return
    }
    await storeKey()
    onModels(r.models)
    setSaved(`Key works and is saved. ${r.models.length} ${r.models.length === 1 ? 'model' : 'models'} available.`)
  })
  const saveAnyway = useAction(storeKey)
  const remove = useAction(async () => {
    await window.agent.deleteKey(meta.id)
    await refreshKeys()
    setSaved(undefined)
    setEditing(true)
  })

  const label = meta.keyRequired ? 'API key' : 'API key (optional)'
  const hint = 'Stored on this Mac, encrypted with the system keychain. It is never shown again or sent anywhere except this provider.'

  if (!keys.store.available) {
    return (
      <Field label={label} hint={hint}>
        <Callout tone="danger" title="Keys can't be stored on this computer">
          {keys.store.reason}
        </Callout>
      </Field>
    )
  }

  return (
    <Field label={label} hint={hint} htmlFor="api-key">
      {status?.unreadable && (
        <div className="mb-3">
          <Callout tone="confirm">The saved key can no longer be read on this Mac (the keychain entry changed). Enter it again.</Callout>
        </div>
      )}
      {!editing && status?.hasKey ? (
        <div className="flex items-center gap-2">
          <span className="inline-flex h-9 flex-1 items-center gap-2 rounded-lg border border-line-soft bg-sunken px-3 text-muted">
            <CheckIcon className="size-4 text-ok" />
            Saved key ending in <span className="font-medium text-ink tabular-nums">{status.hint ?? '••••'}</span>
          </span>
          <Button onClick={() => setEditing(true)}>Replace</Button>
          <Button variant="danger" onClick={() => void remove.run()} busy={remove.busy}>
            Remove
          </Button>
        </div>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (value.trim()) void checkAndSave.run()
          }}
        >
          <input
            id="api-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            className={inputClass}
            value={value}
            placeholder={meta.id === 'anthropic' ? 'sk-ant-…' : meta.id === 'openai' ? 'sk-…' : 'Paste your key'}
            onChange={(e) => {
              setValue(e.target.value)
              setFailed(undefined)
            }}
          />
          <Button variant="primary" type="submit" busy={checkAndSave.busy} disabled={!value.trim()}>
            Check and save
          </Button>
          {status?.hasKey && !status.unreadable && (
            <Button variant="ghost" onClick={() => (setEditing(false), setValue(''), setFailed(undefined))}>
              Cancel
            </Button>
          )}
        </form>
      )}
      {failed && (
        <div className="mt-3">
          <Callout
            tone="danger"
            title="The provider didn't accept this key"
            action={
              <Button size="sm" onClick={() => void saveAnyway.run()} busy={saveAnyway.busy}>
                Save anyway
              </Button>
            }
          >
            {failed}
          </Callout>
        </div>
      )}
      {saved && (
        <p className="mt-2 text-[13px] text-ok" role="status">
          {saved}
        </p>
      )}
      {(checkAndSave.error || saveAnyway.error || remove.error) && (
        <p className="mt-1.5 text-[13px] text-danger">{checkAndSave.error ?? saveAnyway.error ?? remove.error}</p>
      )}
    </Field>
  )
}

function ModelField({ meta, models }: { meta: ProviderMeta; models?: ModelInfo[] }) {
  const { settings } = useApp()
  const save = useSaveSettings()
  const current = settings.providers[meta.id].visionModel ?? ''
  const usable = useMemo(
    () => (models ?? []).filter((m) => m.supportsImages !== false && !m.deprecated).sort((a, b) => (a.displayName ?? a.id).localeCompare(b.displayName ?? b.id)),
    [models]
  )
  const inList = usable.some((m) => m.id === current)
  const [typing, setTyping] = useState(!models || (!!current && !inList))
  const [text, setText] = useState(current)
  useEffect(() => setText(current), [current])
  useEffect(() => {
    if (models && (!current || inList)) setTyping(false)
  }, [models, current, inList])

  const s = useAction((id: string) => save({ providers: { [meta.id]: { visionModel: id || null } } }))
  const hidden = (models?.length ?? 0) - usable.length

  return (
    <Field
      label="Model"
      hint="The model that looks at each screenshot and picks the next action. It must accept images."
      htmlFor="model"
    >
      {!typing && models ? (
        <div className="flex gap-2">
          <select
            id="model"
            className={`${inputClass} pr-8`}
            value={inList ? current : ''}
            onChange={(e) => {
              if (e.target.value === '__other') setTyping(true)
              else void s.run(e.target.value)
            }}
          >
            {!inList && <option value="">Choose a model</option>}
            {usable.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName && m.displayName !== m.id ? `${m.displayName} (${m.id})` : m.id}
              </option>
            ))}
            <option value="__other">Another model id…</option>
          </select>
        </div>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void s.run(text.trim())
          }}
        >
          <input
            id="model"
            className={inputClass}
            value={text}
            spellCheck={false}
            placeholder={meta.id === 'anthropic' ? 'e.g. claude-sonnet-5-5' : meta.id === 'openai' ? 'e.g. a vision-capable GPT model' : 'Model id'}
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit" busy={s.busy} disabled={text.trim() === current}>
            Save
          </Button>
          {models && (
            <Button variant="ghost" onClick={() => (setTyping(false), setText(current))}>
              Pick from list
            </Button>
          )}
        </form>
      )}
      <p className="mt-1.5 text-[13px] text-muted">
        {!models
          ? 'Test the connection to pick from the models your key can use, or type a model id.'
          : hidden > 0
            ? `${hidden} ${hidden === 1 ? 'model is' : 'models are'} hidden because the provider says they can't read images or are retired.`
            : current
              ? `Using ${current}.`
              : ''}
      </p>
      {s.error && <p className="mt-1.5 text-[13px] text-danger">{s.error}</p>}
    </Field>
  )
}

const EFFORTS: { id: Effort; label: string }[] = [
  { id: '', label: 'Provider default' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' }
]

function EffortField({ meta, effort }: { meta: ProviderMeta; effort: Effort }) {
  const save = useSaveSettings()
  const s = useAction((e: Effort) => save({ providers: { [meta.id]: { effort: e || null } } }))
  return (
    <Field label="Reasoning effort" hint="Higher can be more careful on hard screens, but is slower and costs more. Not every model supports it.">
      <div className="inline-flex rounded-lg border border-line p-0.5" role="radiogroup" aria-label="Reasoning effort">
        {EFFORTS.map((e) => (
          <button
            key={e.id || 'default'}
            type="button"
            role="radio"
            aria-checked={effort === e.id}
            onClick={() => effort !== e.id && void s.run(e.id)}
            className={`h-8 rounded-md px-3 text-[13px] font-medium ${effort === e.id ? 'bg-ink text-surface' : 'text-muted hover:text-ink'}`}
          >
            {e.label}
          </button>
        ))}
      </div>
      {s.error && <p className="mt-1.5 text-[13px] text-danger">{s.error}</p>}
    </Field>
  )
}
