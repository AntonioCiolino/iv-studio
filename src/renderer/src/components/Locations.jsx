import { useEffect, useState } from 'react'
import { fileUrl } from './edit/model'
import './Locations.css'

export default function Locations({ onUse, label = 'Use location', defaultViewOnly = false }) {
  const [rows, setRows] = useState([])
  const [selected, select] = useState('')
  const [archived, showArchived] = useState(false)
  const [name, rename] = useState('')
  const [description, describe] = useState('')
  const [cover, choose] = useState(null)
  const [problem, report] = useState('')
  const [busy, wait] = useState(false)
  const lib = window.ivstudio.locations
  const item = rows.find(l => l.id === selected)
  const options = rows.filter(l => !!l.archived === archived)
  function pick(l) {
    select(l?.id || '')
    rename(l?.name || '')
    describe(l?.description || '')
    choose(l?.pictures?.[0] || null)
    report('')
  }
  useEffect(() => {
    lib.list().then(list => {setRows(list); pick(list.find(l => !l.archived))}, e=>report(e.message))
  },[])
  async function run(fn) {
    wait(true)
    report('')
    try { await fn() } catch(e) { report(e.message) } finally { wait(false) }
  }
  const save = async (extra = {}) => {
    const result = await lib.save({id:selected || undefined,name,description,cover,...extra})
    setRows(await lib.list())
    pick(!!result.archived === archived ? result : null)
  }
  const add = () => run(async () => {
    const raw = await window.ivstudio.files.pick('picture')
    const files = [raw].flat().filter(Boolean).map(x=>x.path || x)
    if (files.length) await save({files})
  })
  const dirty = item && (name !== item.name || description !== item.description)
  return <details className="film-library">
    <summary>Location library · {rows.filter(l=>!l.archived).length}</summary>
    <fieldset disabled={busy}>
      <div className="film-actions">
        <select aria-label="Saved location" value={selected} onChange={e=>pick(rows.find(l=>l.id===e.target.value))}>
          <option value="">{archived ? 'Choose an archived location' : '+ New location'}</option>
          {options.map(l=><option key={l.id} value={l.id}>{l.name} ({l.pictures.length})</option>)}
        </select>
        <button className="link-btn" onClick={()=>{showArchived(!archived);pick(null)}}>{archived?'Library':'Archived'}</button>
      </div>
      {!archived && <>
        <input aria-label="Location name" value={name} placeholder="Location name" maxLength={80} onChange={e=>rename(e.target.value)}/>
        <input aria-label="Location description" value={description} placeholder="What should stay the same in every shot?" onChange={e=>describe(e.target.value)}/>
      </>}
      {item && <div className="film-actions">
        {item.pictures.map((p,i)=><button key={p} aria-label={'View '+(i+1)} aria-pressed={cover===p} onClick={()=>choose(p)}><img src={fileUrl(p)} alt="" /></button>)}
      </div>}
      {item && !archived && <p className="small dim">Select a view to use in your scene. Save to make it the default for future projects.</p>}
      <div className="film-actions">
        {!archived && <>
          <button className="btn btn-small" disabled={!name.trim()} onClick={add}>{item?'+ Photos':'Choose photos & save'}</button>
          {item && <button className="btn btn-small" onClick={()=>run(()=>save())}>Save changes</button>}
          {item && <button className="btn btn-primary btn-small" disabled={dirty || (defaultViewOnly && cover !== item.pictures[0])} onClick={()=>run(()=>onUse({...item,pictures:[cover,...item.pictures.filter(p=>p!==cover)]}))}>{label}</button>}
          {item && (dirty || (defaultViewOnly && cover !== item.pictures[0])) && <span className="small dim">Save changes to use this version.</span>}
        </>}
        {item && <button className="link-btn" onClick={()=>run(()=>save({archived:!archived}))}>{archived?'Restore':'Archive'}</button>}
      </div>
      {problem && <p role="alert" className="small pink">{problem}</p>}
    </fieldset>
  </details>
}
