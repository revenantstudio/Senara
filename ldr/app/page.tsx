'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { sb } from '@/lib/supabase'

type Msg = { id: string; sender_id: string; body: string | null; image_path: string | null; reply_to: string | null; created_at: string; read_at: string | null; deleted: boolean }
type Prof = { id: string; name: string; couple_id: string | null }
const btn = 'rounded-full bg-rose-300/90 text-[#2a1020] px-5 py-2 font-medium hover:bg-rose-200 disabled:opacity-50'
const inp = 'w-full rounded-xl bg-white/10 border border-white/15 px-4 py-3 placeholder:text-white/40'

export default function Home() {
  const [uid, setUid] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    sb.auth.getSession().then(({ data }) => { setUid(data.session?.user.id ?? null); setReady(true) })
    const { data } = sb.auth.onAuthStateChange((_e, s) => setUid(s?.user.id ?? null))
    return () => data.subscription.unsubscribe()
  }, [])
  if (!ready) return null
  return <main className="mx-auto max-w-2xl px-4 py-6">{uid ? <Space uid={uid} /> : <Auth />}</main>
}

function Auth() {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [f, setF] = useState({ email: '', password: '', name: '' })
  const [msg, setMsg] = useState('')
  const go = async () => {
    setMsg('')
    const r = mode === 'in'
      ? await sb.auth.signInWithPassword({ email: f.email, password: f.password })
      : await sb.auth.signUp({ email: f.email, password: f.password, options: { data: { name: f.name } } })
    if (r.error) setMsg(r.error.message)
    else if (mode === 'up' && !r.data.session) setMsg('Cek email kamu untuk konfirmasi, lalu masuk.')
  }
  return (
    <div className="glass rounded-3xl p-8 mt-16 space-y-4">
      <h1 className="font-serif text-4xl">Kita</h1>
      <p className="text-white/60">Ruang kecil untuk berdua, di mana pun kalian berada.</p>
      {mode === 'up' && <input className={inp} placeholder="Nama panggilan" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />}
      <input className={inp} type="email" placeholder="Email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} />
      <input className={inp} type="password" placeholder="Password (min. 6 karakter)" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} />
      {msg && <p className="text-rose-200 text-sm">{msg}</p>}
      <div className="flex items-center gap-4">
        <button className={btn} onClick={go}>{mode === 'in' ? 'Masuk' : 'Buat akun'}</button>
        <button className="text-white/60 underline" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>{mode === 'in' ? 'Belum punya akun' : 'Sudah punya akun'}</button>
      </div>
    </div>
  )
}

function Space({ uid }: { uid: string }) {
  const [profs, setProfs] = useState<Prof[] | null>(null)
  const [code, setCode] = useState('')
  const [join, setJoin] = useState('')
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    const { data } = await sb.from('profiles').select('id,name,couple_id')
    setProfs((data as Prof[]) ?? [])
    const { data: c } = await sb.from('couples').select('invite_code').maybeSingle()
    setCode(c?.invite_code ?? '')
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const ch = sb.channel('profiles-watch').on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, load).subscribe()
    return () => { sb.removeChannel(ch) }
  }, [load])
  if (!profs) return null
  const me = profs.find(p => p.id === uid)
  const partner = profs.find(p => p.id !== uid && p.couple_id === me?.couple_id)
  const rpc = async (fn: string, args?: object) => { setErr(''); const { error } = await sb.rpc(fn, args); if (error) setErr(error.message); else load() }
  const out = <button className="text-white/50 text-sm underline" onClick={() => sb.auth.signOut()}>Keluar</button>

  if (!me?.couple_id) return (
    <div className="glass rounded-3xl p-8 mt-16 space-y-5">
      <h2 className="font-serif text-3xl">Hubungkan kalian</h2>
      <button className={btn} onClick={() => rpc('create_couple')}>Buat ruang baru</button>
      <div className="flex gap-2"><input className={inp} placeholder="Atau masukkan kode dari pasanganmu" value={join} onChange={e => setJoin(e.target.value)} /><button className={btn} onClick={() => rpc('join_couple', { code: join })}>Gabung</button></div>
      {err && <p className="text-rose-200 text-sm">{err}</p>}{out}
    </div>
  )
  if (!partner) return (
    <div className="glass rounded-3xl p-8 mt-16 space-y-4 text-center">
      <p className="text-white/60">Bagikan kode ini ke pasanganmu</p>
      <p className="font-serif text-5xl tracking-widest">{code}</p>
      <p className="text-white/50 text-sm">Halaman ini akan berganti otomatis saat dia bergabung. Ruang ini hanya muat dua orang.</p>{out}
    </div>
  )
  return <Chat uid={uid} coupleId={me.couple_id} partner={partner} signOut={out} />
}

function Chat({ uid, coupleId, partner, signOut }: { uid: string; coupleId: string; partner: Prof; signOut: React.ReactNode }) {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [reply, setReply] = useState<Msg | null>(null)
  const [online, setOnline] = useState(false)
  const [urls, setUrls] = useState<Record<string, string>>({})
  const end = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    const { data } = await sb.from('messages').select('*').order('created_at')
    setMsgs((data as Msg[]) ?? [])
  }, [])
  useEffect(() => {
    load()
    const ch = sb.channel(`msgs-${coupleId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `couple_id=eq.${coupleId}` }, load).subscribe()
    const pr = sb.channel(`presence-${coupleId}`, { config: { presence: { key: uid } } })
      .on('presence', { event: 'sync' }, () => setOnline(partner.id in pr.presenceState()))
      .subscribe(s => { if (s === 'SUBSCRIBED') pr.track({ at: Date.now() }) })
    return () => { sb.removeChannel(ch); sb.removeChannel(pr) }
  }, [coupleId, uid, partner.id, load])

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth' })
    if (msgs.some(m => m.sender_id !== uid && !m.read_at)) sb.rpc('mark_read')
    msgs.filter(m => m.image_path && !urls[m.image_path]).forEach(async m => {
      const { data } = await sb.storage.from('photos').createSignedUrl(m.image_path!, 3600)
      if (data) setUrls(u => ({ ...u, [m.image_path!]: data.signedUrl }))
    })
  }, [msgs, uid, urls])

  const send = async (body: string) => {
    if (!body.trim()) return
    setText(''); const r = reply?.id ?? null; setReply(null)
    await sb.from('messages').insert({ couple_id: coupleId, sender_id: uid, body, reply_to: r })
  }
  const sendPhoto = async (file: File) => {
    const path = `${coupleId}/${crypto.randomUUID()}.${file.name.split('.').pop()}`
    const { error } = await sb.storage.from('photos').upload(path, file)
    if (!error) await sb.from('messages').insert({ couple_id: coupleId, sender_id: uid, image_path: path })
  }
  const by = (id: string | null) => msgs.find(m => m.id === id)
  const t = (s: string) => new Date(s).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })

  return (
    <div className="flex flex-col h-[calc(100dvh-3rem)]">
      <header className="glass rounded-2xl px-5 py-3 flex items-center justify-between">
        <div><p className="font-serif text-2xl leading-none">{partner.name}</p>
          <p className="text-sm text-white/60 mt-1"><span className={`inline-block w-2 h-2 rounded-full mr-2 ${online ? 'bg-emerald-300' : 'bg-white/30'}`} />{online ? 'Online' : 'Offline'}</p></div>
        {signOut}
      </header>
      <div className="flex-1 overflow-y-auto py-4 space-y-2">
        {msgs.length === 0 && <p className="text-center text-white/40 mt-10">Belum ada pesan. Sapa dia lebih dulu.</p>}
        {msgs.map(m => { const mine = m.sender_id === uid; const q = by(m.reply_to); return (
          <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[80%] rounded-2xl px-4 py-2 ${mine ? 'bg-rose-300/90 text-[#2a1020]' : 'glass'}`}>
              {q && <p className="text-xs opacity-60 border-l-2 border-current pl-2 mb-1 truncate">{q.deleted ? 'Pesan dihapus' : q.body ?? 'Foto'}</p>}
              {m.deleted ? <i className="opacity-60">Pesan dihapus</i> : <>
                {m.image_path && (urls[m.image_path] ? <img src={urls[m.image_path]} alt="Foto" className="rounded-xl max-h-72 mb-1" /> : <div className="w-48 h-32 rounded-xl bg-white/10 animate-pulse" />)}
                {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}</>}
              <p className="text-[11px] opacity-60 mt-1 flex gap-2 justify-end">
                {!m.deleted && <button onClick={() => setReply(m)}>Balas</button>}
                {mine && !m.deleted && <button onClick={() => sb.rpc('delete_message', { mid: m.id })}>Hapus</button>}
                {t(m.created_at)}{mine && !m.deleted && (m.read_at ? ' ✓✓' : ' ✓')}</p>
            </div></div>) })}
        <div ref={end} />
      </div>
      {reply && <div className="glass rounded-xl px-4 py-2 text-sm flex justify-between"><span className="truncate">Membalas: {reply.body ?? 'Foto'}</span><button onClick={() => setReply(null)}>Batal</button></div>}
      <div className="flex gap-1 py-2">{['❤️', '😘', '🥺', '😂', '🫶', '🌙'].map(e => <button key={e} className="glass rounded-full w-9 h-9" onClick={() => send(e)}>{e}</button>)}</div>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); send(text) }}>
        <label className="glass rounded-full w-12 grid place-items-center cursor-pointer" aria-label="Kirim foto">📷
          <input type="file" accept="image/*" hidden onChange={e => e.target.files?.[0] && sendPhoto(e.target.files[0])} /></label>
        <input className={inp} placeholder="Tulis pesan…" value={text} onChange={e => setText(e.target.value)} />
        <button className={btn}>Kirim</button>
      </form>
    </div>
  )
}
