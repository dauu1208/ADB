// Type-to-search member picker. Replaces <Select> over d.members, which on SQL Server only holds a ~300-member
// sample of the 36,000 members. Typing (code M20000, name, phone, CCCD or card) searches through
// memberService.list (SQL: GET /api/members/search, scoped by role; mock: local filter). The picked member is
// pinned into the snapshot (pinMembers) before onChange, so screens that read d.members can find it.
import React from 'react';
import {memberService} from '../../services/memberService';
import {pinMembers} from '../../services/apiClient';
import type {Scope} from '../../types/common';
import type {MemberListRow} from '../../types/member';

interface Props {label?: string; value: string; name?: string; scope: Scope; onChange: (id: string) => void; placeholder?: string; disabled?: boolean}
interface State {text: string; open: boolean; rows: MemberListRow[]; total: number; busy: boolean; error: string; active: number; picked: string}
const SHOW = 8;

export class MemberPicker extends React.Component<Props, State> {
  state: State = {text: '', open: false, rows: [], total: 0, busy: false, error: '', active: 0, picked: ''};
  private timer?: ReturnType<typeof setTimeout>;
  private seq = 0;
  private box = React.createRef<HTMLDivElement>();

  componentDidMount() { document.addEventListener('mousedown', this.outside); }
  componentWillUnmount() { clearTimeout(this.timer); this.seq++; document.removeEventListener('mousedown', this.outside); }

  outside = (e: MouseEvent) => {
    if (this.state.open && this.box.current && !this.box.current.contains(e.target as Node)) this.close();
  };
  close = () => { clearTimeout(this.timer); this.seq++; this.setState({open: false, text: '', busy: false}); };

  shown() {
    const {value, name} = this.props;
    const label = name || (this.state.picked.startsWith(value + ' · ') ? this.state.picked.slice(value.length + 3) : '');
    return value ? (label ? `${value} · ${label}` : value) : '';
  }

  search = async (text: string) => {
    const n = ++this.seq;
    this.setState({busy: true, error: ''});
    try {
      const r = await memberService.list({...this.props.scope, search: text.trim() || undefined, page: 1});
      if (n === this.seq) this.setState({rows: r.rows.slice(0, SHOW), total: r.total, busy: false, active: 0});
    } catch (e) {
      if (n === this.seq) this.setState({rows: [], total: 0, busy: false, error: (e as Error).message});
    }
  };
  type = (text: string) => {
    this.setState({text, open: true});
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.search(text), 300);
  };
  focus = () => {
    if (this.state.open) return;
    this.setState({open: true, text: ''});
    this.search('');
  };
  pick = async (m: MemberListRow) => {
    this.seq++;
    clearTimeout(this.timer);
    this.setState({open: false, text: '', busy: true, picked: `${m.id} · ${m.name}`});
    try { await pinMembers([m.id]); } catch { /* the screen reports its own load error */ }
    this.setState({busy: false});
    this.props.onChange(m.id);
  };
  key = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const {rows, active, open} = this.state;
    if (e.key === 'Escape') { this.close(); return; }
    if (!open) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.setState({active: Math.min(active + 1, rows.length - 1)}); }
    if (e.key === 'ArrowUp') { e.preventDefault(); this.setState({active: Math.max(active - 1, 0)}); }
    if (e.key === 'Enter' && rows[active] && !this.state.busy) { e.preventDefault(); this.pick(rows[active]); }
  };

  render() {
    const {label, placeholder, disabled} = this.props;
    const {open, text, rows, total, busy, error, active} = this.state;
    return <div className="field member-picker" ref={this.box}>
      {label && <span>{label}</span>}
      <input aria-label={label} role="combobox" aria-expanded={open} disabled={disabled}
        value={open ? text : this.shown()} placeholder={open ? this.shown() || placeholder || 'Gõ mã M..., tên, SĐT, CCCD' : placeholder || 'Gõ mã M..., tên, SĐT, CCCD'}
        onFocus={this.focus} onChange={e => this.type(e.target.value)} onKeyDown={this.key}/>
      {open && <div className="picker-list" role="listbox">
        {error ? <div className="picker-note danger-text">{error}</div>
          : !busy && !rows.length ? <div className="picker-note">Không tìm thấy hội viên phù hợp.</div>
          : rows.map((m, i) => <button type="button" key={m.id} role="option" aria-selected={i === active}
              className={i === active ? 'active' : ''} onMouseDown={e => e.preventDefault()} onMouseEnter={() => this.setState({active: i})}
              onClick={() => this.pick(m)}>
              <b>{m.id}</b><span>{m.name}</span><small>{m.phone}</small>
            </button>)}
        <div className="picker-note">{busy ? 'Đang tìm…' : total > rows.length ? `${rows.length} / ${total.toLocaleString('vi-VN')} kết quả, gõ thêm để lọc` : rows.length ? `${rows.length} kết quả` : ''}</div>
      </div>}
    </div>;
  }
}
