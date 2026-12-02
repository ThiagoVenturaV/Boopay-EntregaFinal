'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { answerFromPlaybook } from '../../../src/commerce/sales-topics';
import { portalRequest } from './request';
import styles from './portal.module.css';

type Rule = { keywords: string[]; answer: string };
type Playbook = { revision: number; draft: { training: string; rules: Rule[] }; publishedVersion: number | null; canRestore: boolean };
type Preview = { seller: string; answer: string | null };
const maxTrainingLength = 40000;

export function PlaybookEditor({ endpoint, demo, seller, offers }: {
  endpoint: string; demo: boolean; seller: string; offers: { offer_id: string; name: string }[];
}) {
  const [state, setState] = useState<Playbook | null>(demo ? {
    revision: 0, draft: { training: '', rules: [] }, canRestore: false, publishedVersion: null
  } : null);
  const [keywordFields, setKeywordFields] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [productId, setProductId] = useState('');
  const [question, setQuestion] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const selectedOffer = offers.find(offer => offer.offer_id === productId);

  async function load(signal?: AbortSignal) {
    const next = await portalRequest<Playbook>(endpoint, 'GET', undefined, signal);
    setState(next);
    setKeywordFields(next.draft.rules.map(rule => rule.keywords.join(', ')));
    setDirty(false);
    setPreview(null);
  }

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    load(controller.signal).catch(() => {
      if (!controller.signal.aborted) setError('Não foi possível carregar o playbook.');
    });
    return () => controller.abort();
  }, [endpoint, demo]);

  async function change(action: 'save' | 'publish' | 'unpublish' | 'restore') {
    if (!state || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (demo) {
        const revision = state.revision + 1;
        setState({
          ...state, revision,
          publishedVersion: action === 'publish' || action === 'restore' ? revision
            : action === 'unpublish' ? null : state.publishedVersion,
          canRestore: action === 'publish' || action === 'unpublish' ? state.publishedVersion !== null : state.canRestore
        });
        setDirty(false);
      } else {
        if (action === 'save') await portalRequest(endpoint, 'PUT', { revision: state.revision, ...state.draft });
        else await portalRequest(endpoint + '/publication', 'POST', { revision: state.revision, action });
        await load();
      }
      setNotice(action === 'save' ? 'Rascunho salvo.' : 'Publicação atualizada.');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  function edit(draft: Playbook['draft']) {
    if (!state) return;
    setState({ ...state, draft });
    setDirty(true);
    setPreview(null);
    setNotice('');
    setError('');
  }

  async function importTraining(file: File) {
    if (!state || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!/\.(txt|md)$/i.test(file.name) || file.size > maxTrainingLength * 4) {
        throw new Error('Escolha um arquivo TXT ou Markdown de até 40.000 caracteres.');
      }
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).trim();
      if (!text || /\p{Cc}/u.test(text.replace(/[\n\r\t]/g, ''))) throw new Error('Escolha um arquivo de texto preenchido.');
      const training = [state.draft.training.trim(), text].filter(Boolean).join('\n\n');
      if (training.length > maxTrainingLength) throw new Error('O texto importado e o treinamento atual ultrapassam 40.000 caracteres.');
      edit({ ...state.draft, training });
      setNotice('Texto adicionado. Revise o conteúdo e salve o rascunho.');
    } catch (error) {
      setError(error instanceof TypeError ? 'Salve o arquivo com codificação UTF-8 e tente novamente.'
        : error instanceof Error ? error.message : 'Não foi possível ler o arquivo.');
    } finally {
      setBusy(false);
    }
  }

  async function testAnswer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state || busy || !selectedOffer || !question.trim()) return;
    setBusy(true);
    setError('');
    setPreview(null);
    try {
      const rules = state.draft.rules.map(rule => ({ ...rule, answer: rule.answer.trim() }));
      if (rules.some(rule => !rule.answer || !rule.keywords.length || rule.keywords.length > 10 ||
        rule.keywords.some(keyword => keyword.length < 2 || keyword.length > 80))) {
        throw new Error('Preencha as respostas e use de uma a dez palavras ou frases de 2 a 80 caracteres por resposta.');
      }
      const input = { productId: selectedOffer.offer_id, question: question.trim(), rules };
      setPreview(demo ? { seller, answer: answerFromPlaybook(rules, input.question) }
        : await portalRequest<Preview>(endpoint + '/preview', 'POST', input));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Não foi possível testar a resposta.');
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void change('save');
  }

  return (
    <section className={styles.stack} aria-labelledby="playbook-title">
      <h2 id="playbook-title">Playbook de atendimento</h2>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!state ? <button type="button" onClick={() => void load().catch(() => setError('Não foi possível carregar o playbook.'))}>Carregar playbook</button> : <>
        <form className={styles.form} onSubmit={save}>
          <p className={styles.muted}>O treinamento fica privado. Publique somente respostas que o comprador pode receber.</p>
          <p>{state.publishedVersion === null ? 'Sem versão publicada' : 'Versão publicada ' + state.publishedVersion}</p>
          <label>Treinamento interno
            <textarea value={state.draft.training} maxLength={maxTrainingLength} rows={4} disabled={busy}
              onChange={event => edit({ ...state.draft, training: event.target.value })} />
          </label>
          <label>Adicionar texto de arquivo (.txt ou .md)
            <input type="file" accept=".txt,.md" disabled={busy}
              onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void importTraining(file);
              }} />
          </label>
          {state.draft.rules.map((rule, index) => (
            <fieldset key={index} className={styles.form} disabled={busy}>
              <legend>Resposta {index + 1}</legend>
              <label>Palavras ou frases, separadas por vírgulas
                <input value={keywordFields[index] ?? ''} required maxLength={820}
                  onChange={event => {
                    const text = event.target.value;
                    setKeywordFields(previous => previous.map((value, i) => i === index ? text : value));
                    edit({ ...state.draft, rules: state.draft.rules.map((item, i) => i === index
                      ? { ...item, keywords: text.split(',').map(word => word.trim()).filter(Boolean) }
                      : item) });
                  }} />
              </label>
              <label>Resposta ao comprador
                <textarea required maxLength={600} rows={2} value={rule.answer}
                  onChange={event => edit({ ...state.draft, rules: state.draft.rules.map((item, i) => i === index
                    ? { ...item, answer: event.target.value } : item) })} />
              </label>
              <button type="button" onClick={() => {
                setKeywordFields(previous => previous.filter((_, i) => i !== index));
                edit({ ...state.draft, rules: state.draft.rules.filter((_, i) => i !== index) });
              }}>Remover resposta {index + 1}</button>
            </fieldset>
          ))}
          <div className={styles.actions}>
            <button type="button" disabled={busy || state.draft.rules.length >= 20}
              onClick={() => {
                setKeywordFields(previous => [...previous, '']);
                edit({ ...state.draft, rules: [...state.draft.rules, { keywords: [], answer: '' }] });
              }}>Adicionar resposta</button>
            <button type="submit" disabled={busy || !dirty}>Salvar rascunho</button>
            <button className={styles.primary} type="button" disabled={busy || dirty || !state.draft.rules.length}
              onClick={() => void change('publish')}>Publicar</button>
            {state.publishedVersion !== null && (
              <button type="button" disabled={busy || dirty} onClick={() => void change('unpublish')}>Retirar publicação</button>
            )}
            {state.canRestore && (
              <button type="button" disabled={busy || dirty} onClick={() => void change('restore')}>Restaurar versão anterior</button>
            )}
          </div>
        </form>
        <form className={styles.form} onSubmit={testAnswer} aria-labelledby="playbook-preview-title">
          <h3 id="playbook-preview-title">Testar respostas do rascunho</h3>
          {!offers.length ? <p className={styles.muted}>Importe uma oferta para testar uma pergunta sobre ela.</p> : <>
            <p className={styles.muted}>Use uma pergunta de comprador para conferir qual resposta as regras do rascunho selecionam.</p>
            <label>Oferta para testar
              <select value={selectedOffer?.offer_id ?? ''} disabled={busy} required
                onChange={event => { setProductId(event.target.value); setPreview(null); }}>
                <option value="">Selecione uma oferta</option>
                {offers.map(offer => <option key={offer.offer_id} value={offer.offer_id}>{offer.name}</option>)}
              </select>
            </label>
            <label>Pergunta do comprador
              <input required maxLength={500} disabled={busy} value={question}
                onChange={event => { setQuestion(event.target.value); setPreview(null); }} />
            </label>
            <button type="submit" disabled={busy || !selectedOffer || !question.trim()}>Testar resposta</button>
            {preview && selectedOffer && <p role="status">
              <strong>{preview.seller}</strong> · {preview.answer ?? 'Nenhuma regra do rascunho correspondeu à pergunta.'}
            </p>}
          </>}
        </form>
      </>}
    </section>
  );
}
