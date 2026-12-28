import { READY_TYPES } from '@eco/forge';
import { Icon } from '../../components/Icon.tsx';
import { Card } from '../../components/ui.tsx';
import { href } from '../../router.ts';
import { LATER, UPCOMING } from './list.ts';

/** « Prochaines sorties » : ce qui se prépare, dans l'ordre et sans date (ADR-168). */
export default function UpcomingView() {
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <div>
          <h1>Prochaines sorties</h1>
          <p className="lead">Ce qui se prépare, dans l’ordre prévu. Sans date : chaque nouveauté arrive quand elle marche vraiment.</p>
        </div>
      </header>

      <ol className="upcoming">
        {UPCOMING.map((u, i) => (
          <li key={u.id}>
            <section className="card" aria-labelledby={`sortie-${u.id}`}>
              <h2 id={`sortie-${u.id}`}>
                <Icon name={u.icon} size={24} /> <span>{i + 1}. {u.name}</span>
              </h2>
              <p className="muted">{u.hint}</p>
              <ul>{u.items.map((x) => <li key={x}>{x}</li>)}</ul>
            </section>
          </li>
        ))}
      </ol>

      <Card title="Gardé pour plus tard">
        <p>{LATER}. Ces idées ne sont pas commencées : Forge ne les propose donc plus.</p>
      </Card>

      <Card title="Ce qui marche aujourd’hui">
        <ul className="list">
          {READY_TYPES.map((t) => (
            <li key={t.id}>
              <span aria-hidden>{t.icon}</span>
              <span><strong>{t.name}</strong><small>{t.description}</small></span>
            </li>
          ))}
        </ul>
        <p className="row">
          <a className="btn btn-primary" href={href({ name: 'creer' })}>Créer un projet</a>
        </p>
      </Card>
    </div>
  );
}
