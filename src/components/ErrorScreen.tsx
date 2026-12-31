import { Component, type ReactNode } from 'react';
import { kv, store } from '../lib/store';
import { dayKey } from '../lib/format';
import { download } from '../lib/download';

/** Reads the log as it was saved, without going through the app, since the app may be what failed on it. */
const savedLog = () => { try { return kv?.getItem(store.key) ?? null; } catch { return null; } };

/** Shown in place of the app when a screen fails to draw, so the person gets a way out and their log instead of a blank page. */
export class ErrorScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    const log = savedLog();
    return (
      <main className="gutter">
        <div className="wrap view" style={{ paddingBlock: 48 }}>
          <section className="tile" role="alert">
            <h1 className="lead">Peptidal couldn't show this screen.</h1>
            <p className="sub">{log ? "Your log is still saved on this device. Reload to try again. If this comes back, download your log so you have a copy." : 'Reload to try again.'}</p>
            <div className="row-wrap">
              {/* Today, in case it is the address itself that can't be read. */}
              <button type="button" className="btn" onClick={() => { window.location.hash = 'today'; window.location.reload(); }}>Reload</button>
              {log && <button type="button" className="btn ghost" onClick={() => download(`peptidal-log-${dayKey(new Date())}.json`, log, 'application/json')}>Download my log</button>}
            </div>
            <p className="sub">In an emergency, call 911. Poison Control is <span style={{ whiteSpace: 'nowrap' }}>1-800-222-1222</span>.</p>
          </section>
        </div>
      </main>
    );
  }
}
