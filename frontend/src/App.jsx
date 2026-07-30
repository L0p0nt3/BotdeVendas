import { useEffect, useState } from 'react';
import axios from 'axios';
import {
  Activity,
  Smartphone,
  Play,
  CheckCircle2,
  XCircle,
  ShoppingCart,
  Zap,
  Package,
  Send,
  Clock,
  RotateCcw,
  Store,
} from 'lucide-react';

const API = 'http://localhost:3001';

const fmtPrice = (n) =>
  n != null ? `R$ ${Number(n).toFixed(2).replace('.', ',')}` : '—';

const SOURCE_LABEL = {
  magalu: 'Magalu',
  mercadolivre: 'Mercado Livre',
  all: 'Todas',
};

// ─── Componentes base ─────────────────────────────────────────────────────────

function StatusPill({ label, value, state }) {
  const dotClass =
    state === 'online' || state === 'connected'
      ? 'status-dot--online'
      : state === 'loading'
      ? 'status-dot--loading'
      : 'status-dot--offline';
  return (
    <div className="status-pill">
      <span className={`status-dot ${dotClass}`} />
      <span>{label}: {value}</span>
    </div>
  );
}

function StatCard({ label, value, colorClass }) {
  return (
    <div className="stat-card">
      <span className="stat-card__label">{label}</span>
      <span className={`stat-card__value ${colorClass || ''}`}>{value}</span>
    </div>
  );
}

function SourceBadge({ source }) {
  if (source === 'magalu') {
    return <span className="source-badge source-badge--magalu">Magalu</span>;
  }
  return <span className="source-badge source-badge--ml">ML</span>;
}

// ─── App Principal ────────────────────────────────────────────────────────────

function App() {
  const [status, setStatus] = useState({
    api: 'loading',
    whatsapp: 'loading',
    botRunning: false,
    lastRunAt: null,
    lastRunSummary: null,
    sources: { magalu: true, mercadolivre: true },
  });
  const [allProducts, setAllProducts] = useState([]);
  const [sourceFilter, setSourceFilter] = useState('all');
  const [qrCode, setQrCode] = useState(null);
  const [pairingCode, setPairingCode] = useState(null);
  const [actionMsg, setActionMsg] = useState(null);
  const [runSource, setRunSource] = useState('all');
  const [groups, setGroups] = useState(null);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [targetGroup, setTargetGroup] = useState(null);
  const [savingGroup, setSavingGroup] = useState(false);

  // ── Polling ─────────────────────────────────────────────────────────────────

  const fetchData = async () => {
    try {
      const [resStatus, resProducts] = await Promise.all([
        axios.get(`${API}/api/status`),
        axios.get(`${API}/api/products`),
      ]);
      setStatus(resStatus.data);
      setAllProducts(resProducts.data);

      if (resStatus.data.whatsapp !== 'connected') {
        const resQr = await axios.get(`${API}/api/whatsapp/qr`);
        setQrCode(resQr.data.qr);
        setPairingCode(resQr.data.pairingCode);
      } else {
        setQrCode(null);
        setPairingCode(null);
      }
    } catch {
      setStatus({ api: 'offline', whatsapp: 'offline', botRunning: false, sources: {} });
    }
  };

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 5000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (status.whatsapp === 'connected') {
      axios.get(`${API}/api/whatsapp/target-group`)
        .then(r => setTargetGroup(r.data.groupId || null))
        .catch(() => {});
    }
  }, [status.whatsapp]);

  const handleListGroups = async () => {
    setLoadingGroups(true);
    try {
      const res = await axios.get(`${API}/api/whatsapp/groups`);
      setGroups(res.data.ok ? res.data.groups : []);
    } catch {
      setGroups([]);
    } finally {
      setLoadingGroups(false);
    }
  };

  const handleSelectGroup = async (groupId) => {
    setSavingGroup(groupId);
    try {
      await axios.post(`${API}/api/whatsapp/target-group`, { groupId });
      setTargetGroup(groupId);
    } catch (err) {
      setActionMsg({ type: 'err', text: `❌ Erro ao salvar grupo: ${err.response?.data?.error || err.message}` });
      setTimeout(() => setActionMsg(null), 5000);
    } finally {
      setSavingGroup(false);
    }
  };

  // ── Ações ────────────────────────────────────────────────────────────────────

  const handleRunBot = async () => {
    try {
      await axios.post(`${API}/api/run-bot`, { source: runSource });
      setActionMsg({
        type: 'ok',
        text: `✅ Ciclo iniciado para: ${SOURCE_LABEL[runSource]}.`,
      });
      fetchData();
    } catch (err) {
      const msg = err.response?.data?.message || 'Erro ao iniciar o robô.';
      setActionMsg({ type: 'err', text: `❌ ${msg}` });
    } finally {
      setTimeout(() => setActionMsg(null), 5000);
    }
  };

  // ── Derivações ────────────────────────────────────────────────────────────────

  const apiOnline = status.api === 'online';
  const wppOk = status.whatsapp === 'connected';
  const botBusy = status.botRunning;
  const lastRun = status.lastRunSummary;

  const products =
    sourceFilter === 'all'
      ? allProducts
      : allProducts.filter((p) => p.source === sourceFilter);

  const totalMagalu = allProducts.filter((p) => p.source === 'magalu').length;
  const totalML = allProducts.filter((p) => p.source === 'mercadolivre').length;
  const totalSent = allProducts.filter((p) => p.sentToWhatsApp).length;

  // Chips do último ciclo por fonte
  const renderLastRunChips = (src, label) => {
    const d = lastRun?.[src];
    if (!d) return null;
    return (
      <div className="last-run__group">
        <span className="last-run__group-label">{label}</span>
        <span className="last-run__chip">
          <Package size={11} /> {d.scraped} scraped
        </span>
        <span className="last-run__chip last-run__chip--green">
          <Activity size={11} /> {d.newProducts} novos
        </span>
        <span className="last-run__chip last-run__chip--green">
          <Send size={11} /> {d.sent} enviados
        </span>
      </div>
    );
  };

  return (
    <div className="app">

      {/* ── Top Bar ──────────────────────────────────────────────────────────── */}
      <header className="topbar">
        <div className="topbar__brand">
          <ShoppingCart size={22} color="#1a1a2e" strokeWidth={2.5} />
          <span className="topbar__logo">Multi AutoBot</span>
          <span className="topbar__badge">Painel</span>
        </div>
        <div className="topbar__stores">
          <span className="store-tag store-tag--magalu">Magalu</span>
          <span className="store-tag store-tag--ml">Mercado Livre</span>
        </div>
        <div className="topbar__status">
          <StatusPill
            label="API"
            value={status.api === 'online' ? 'Online' : status.api === 'loading' ? 'Carregando' : 'Offline'}
            state={status.api}
          />
          <StatusPill
            label="WhatsApp"
            value={wppOk ? 'Conectado' : status.whatsapp === 'loading' ? 'Carregando' : 'Desconectado'}
            state={wppOk ? 'connected' : status.whatsapp}
          />
        </div>
      </header>

      <main className="main">

        {/* ── Stats ────────────────────────────────────────────────────────── */}
        <div className="stats-grid">
          <StatCard label="Total de Ofertas" value={allProducts.length} colorClass="stat-card__value--blue" />
          <StatCard label="Magalu" value={totalMagalu} colorClass="stat-card__value--yellow" />
          <StatCard label="Mercado Livre" value={totalML} colorClass="stat-card__value--ml" />
          <StatCard label="Enviadas (WhatsApp)" value={totalSent} colorClass="stat-card__value--green" />
          <StatCard
            label="Status do Bot"
            value={botBusy ? '⚙️ Rodando' : '💤 Em espera'}
            colorClass={botBusy ? 'stat-card__value--yellow' : ''}
          />
        </div>

        {/* ── Conectar WhatsApp ─────────────────────────────────────────────── */}
        {!wppOk && apiOnline && (
          <div className="card card--warning">
            <div className="qr-section">
              <div className="qr-section__info">
                <h2>
                  <Smartphone size={20} color="#ffb01f" />
                  Conectar WhatsApp
                </h2>

                {pairingCode ? (
                  <>
                    <p>
                      Digite o código abaixo no seu WhatsApp em{' '}
                      <strong style={{ color: '#f0f2f8' }}>
                        Configurações → Aparelhos conectados → Conectar com número de telefone
                      </strong>
                      :
                    </p>
                    <div className="pairing-code">
                      {pairingCode}
                    </div>
                    <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 8 }}>
                      O código expira em alguns minutos. Se expirar, reinicie o backend.
                    </p>
                  </>
                ) : (
                  <>
                    <p>
                      Escaneie o QR Code ao lado com seu WhatsApp em{' '}
                      <strong style={{ color: '#f0f2f8' }}>
                        Aparelhos conectados → Conectar um aparelho
                      </strong>
                      . O código é atualizado automaticamente.
                    </p>
                  </>
                )}
              </div>

              {!pairingCode && (
                <div className="qr-box">
                  {qrCode ? (
                    <img src={qrCode} alt="QR Code WhatsApp" width={200} height={200} />
                  ) : (
                    <div className="qr-placeholder">
                      <div className="qr-spinner" />
                      <p>Aguardando código do servidor...</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Seletor de Grupo ─────────────────────────────────────────────── */}
        {wppOk && apiOnline && (
          <div className="card card--accent">
            <div className="group-section">
              <div className="group-section__header">
                <p className="card__title">
                  <Smartphone size={18} color="#25d366" />
                  Grupo do WhatsApp
                </p>
                {targetGroup ? (
                  <span className="group-active-badge">
                    ✅ Grupo configurado
                  </span>
                ) : (
                  <span className="group-active-badge group-active-badge--warn">
                    ⚠️ Nenhum grupo selecionado
                  </span>
                )}
              </div>

              {targetGroup && (
                <p className="group-current">
                  <strong>ID atual:</strong> <code>{targetGroup}</code>
                </p>
              )}

              <button
                className="btn btn--ghost"
                onClick={handleListGroups}
                disabled={loadingGroups}
                style={{ marginTop: 12 }}
              >
                {loadingGroups ? (
                  <><span className="btn__spinner" /> Carregando grupos...</>
                ) : (
                  '🔍 Listar Grupos'
                )}
              </button>

              {groups !== null && (
                <div className="group-list">
                  {groups.length === 0 ? (
                    <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                      Nenhum grupo encontrado. Certifique-se de que o número está em pelo menos um grupo.
                    </p>
                  ) : (
                    groups.map((g) => (
                      <div
                        key={g.id}
                        className={`group-item ${targetGroup === g.id ? 'group-item--active' : ''}`}
                      >
                        <div className="group-item__info">
                          <span className="group-item__name">{g.name}</span>
                          <span className="group-item__id">{g.id}</span>
                        </div>
                        <button
                          className={`btn btn--sm ${targetGroup === g.id ? 'btn--green' : 'btn--yellow'}`}
                          onClick={() => handleSelectGroup(g.id)}
                          disabled={savingGroup === g.id}
                        >
                          {savingGroup === g.id ? '...' : targetGroup === g.id ? '✓ Selecionado' : 'Selecionar'}
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Controle Manual ──────────────────────────────────────────────── */}
        <div className="card card--accent">
          <div className="control-row">
            <div className="control-row__meta">
              <p className="card__title">
                <Zap size={18} color="#3483FA" />
                Controle Manual
              </p>
              <p className="card__subtitle">
                Dispara uma varredura imediata. Escolha a fonte ou rode ambas de uma vez.
              </p>

              {/* Seletor de fonte para rodar */}
              <div className="source-selector">
                {['all', 'magalu', 'mercadolivre'].map((s) => (
                  <button
                    key={s}
                    className={`source-btn ${runSource === s ? 'source-btn--active' : ''}`}
                    onClick={() => setRunSource(s)}
                  >
                    {SOURCE_LABEL[s]}
                  </button>
                ))}
              </div>

              {/* Chips do último ciclo */}
              {lastRun && !lastRun.error && (
                <div className="last-run">
                  {renderLastRunChips('magalu', 'Magalu')}
                  {renderLastRunChips('mercadolivre', 'ML')}
                  {lastRun.durationSec && (
                    <span className="last-run__chip">
                      <Clock size={11} /> {lastRun.durationSec}s total
                    </span>
                  )}
                  {lastRun.reset && (
                    <span className="last-run__chip last-run__chip--reset">
                      <RotateCcw size={11} /> banco resetado
                    </span>
                  )}
                </div>
              )}

              {lastRun?.error && (
                <p style={{ color: 'var(--red)', fontSize: 12, marginTop: 8 }}>
                  ❌ Último ciclo falhou: {lastRun.error}
                </p>
              )}
            </div>

            <button
              className="btn btn--yellow"
              onClick={handleRunBot}
              disabled={botBusy || !apiOnline}
            >
              {botBusy ? (
                <>
                  <span className="btn__spinner" style={{ borderTopColor: '#1a1a2e', borderColor: 'rgba(0,0,0,0.2)' }} />
                  Rodando...
                </>
              ) : (
                <>
                  <Play size={18} strokeWidth={2.5} />
                  Rodar Robô Agora
                </>
              )}
            </button>
          </div>

          {actionMsg && (
            <div className={`action-msg action-msg--${actionMsg.type}`}>
              {actionMsg.text}
            </div>
          )}
        </div>

        {/* ── Tabela de Produtos ────────────────────────────────────────────── */}
        <section>
          <div className="section-header">
            <h2>
              <Store size={20} />
              Ofertas Encontradas
            </h2>
            <span className="badge">{allProducts.length} registros</span>

            {/* Filtro de fonte */}
            <div className="filter-group">
              {['all', 'magalu', 'mercadolivre'].map((s) => (
                <button
                  key={s}
                  className={`filter-btn ${sourceFilter === s ? 'filter-btn--active' : ''}`}
                  onClick={() => setSourceFilter(s)}
                >
                  {SOURCE_LABEL[s]}
                </button>
              ))}
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Loja</th>
                  <th>Produto</th>
                  <th>De</th>
                  <th>Por</th>
                  <th style={{ textAlign: 'center' }}>Desconto</th>
                  <th style={{ textAlign: 'center' }}>WhatsApp</th>
                </tr>
              </thead>
              <tbody>
                {products.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <div className="empty-state">
                        <div className="empty-state__emoji">🛒</div>
                        <p>
                          Nenhuma oferta processada ainda. Clique em{' '}
                          <strong>Rodar Robô Agora</strong> para começar.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  products.map((p) => {
                    const pct =
                      p.discountPct > 0
                        ? p.discountPct
                        : p.originalPrice > p.discountPrice
                        ? Math.round(
                            ((p.originalPrice - p.discountPrice) / p.originalPrice) * 100
                          )
                        : 0;

                    return (
                      <tr key={p.id}>
                        <td>
                          <SourceBadge source={p.source} />
                        </td>
                        <td className="td-product">
                          <a href={p.url} target="_blank" rel="noreferrer">
                            {p.title}
                          </a>
                          <div className="td-product__id">{p.uid}</div>
                        </td>
                        <td className="td-original">
                          {p.originalPrice > p.discountPrice ? fmtPrice(p.originalPrice) : '—'}
                        </td>
                        <td className="td-price">{fmtPrice(p.discountPrice)}</td>
                        <td style={{ textAlign: 'center' }}>
                          {pct > 0 ? (
                            <span className="discount-chip">-{pct}%</span>
                          ) : (
                            <span style={{ color: 'var(--text-muted)' }}>—</span>
                          )}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <div className="status-icon">
                            {p.sentToWhatsApp ? (
                              <CheckCircle2 size={20} className="icon-sent" title="Enviado" />
                            ) : (
                              <XCircle size={20} className="icon-not-sent" title="Não enviado" />
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

      </main>
    </div>
  );
}

export default App;
