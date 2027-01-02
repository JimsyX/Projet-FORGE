import { useEffect, useRef } from 'react';
import { conversations, useChat } from '../chat.ts';
import { groupedDestinations, isCurrent, type Destination } from '../nav.ts';
import { href, type Route } from '../router.ts';
import { ForgeMark, Icon } from './Icon.tsx';

interface Props {
  route: Route;
  /** Demandes d'accord en attente. */
  pending: number;
  onClose: () => void;
  onFresh: () => void;
  onSearch: () => void;
}

const [OWN, FOOT, REST] = ['own', 'foot', 'rest'].map((id) => groupedDestinations().find((g) => g.id === id)!) as [Group, Group, Group];
type Group = ReturnType<typeof groupedDestinations>[number];

/** Le menu caché (ADR-187) : tes conversations, puis toutes les pages de Forge. Le même sur téléphone et sur ordinateur. */
export function Menu({ route, pending, onClose, onFresh, onSearch }: Props) {
  const { list, live } = useChat();
  const menu = useRef<HTMLElement>(null);
  useEffect(() => {
    menu.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const open = route.name === 'assistant' ? route.id : undefined;
  const erase = async (c?: { id: string; title: string }) => {
    if (!window.confirm(c ? `Effacer la conversation « ${c.title} » de cet appareil ?` : 'Effacer toutes tes conversations de cet appareil ?')) return;
    if (live && (!c || live.conversationId === c.id)) live.stop();
    await (c ? conversations().delete(c.id) : conversations().clear());
  };
  const link = (d: Destination) => (
    <a key={d.label} href={href(d.route)} className="menu-item" aria-current={isCurrent(d, route) ? 'page' : undefined} onClick={onClose}>
      <Icon name={d.icon} size={20} />
      <span>{d.label}</span>
      {d.route.name === 'controle' && pending > 0 && <span className="nav-count" aria-label={`${pending} demande(s) en attente`}>{pending}</span>}
    </a>
  );

  return (
    <div className="menu-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <nav ref={menu} id="menu" className="menu" aria-label="Menu de Forge">
        <div className="menu-head">
          <span className="brand"><ForgeMark size={30} /><span className="brand-name">Forge</span></span>
          <button className="bare-btn" onClick={onClose} aria-label="Fermer le menu"><Icon name="close" /></button>
        </div>
        <div>
          <button className="menu-item menu-new" onClick={onFresh}><Icon name="plus" size={20} /><span>Nouvelle conversation</span></button>
          <button className="menu-item" onClick={onSearch} title="Ctrl K"><Icon name="search" size={20} /><span>Rechercher</span></button>
        </div>
        {!!list?.length && (
          <section aria-labelledby="menu-talks">
            <h2 id="menu-talks">Conversations</h2>
            <ul className="menu-talks">
              {list.map((c) => (
                <li key={c.id}>
                  <a className="menu-item" href={href({ name: 'assistant', id: c.id })} aria-current={c.id === open ? 'page' : undefined} onClick={onClose}><span>{c.title}</span></a>
                  <button className="bare-btn" aria-label={`Effacer « ${c.title} »`} onClick={() => void erase(c)}><Icon name="trash" size={18} /></button>
                </li>
              ))}
            </ul>
            {list.length > 1 && <button className="link" onClick={() => void erase()}>Tout effacer</button>}
          </section>
        )}
        <section aria-labelledby="menu-own">
          <h2 id="menu-own">{OWN.label}</h2>
          {OWN.items.map(link)}
        </section>
        <div className="menu-foot">
          {FOOT.items.map(link)}
          <details open={REST.items.some((d) => isCurrent(d, route))}>
            <summary className="menu-item"><Icon name="more" size={20} /><span>{REST.label}</span></summary>
            {REST.items.map(link)}
          </details>
        </div>
      </nav>
    </div>
  );
}
