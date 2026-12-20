/**
 * The "Try it" panel: the form behind every class label that ends in *try it*
 * (docs/adr/0031-try-any-item.md). It picks a file from the item, a runtime template, and the
 * program to start, then hands a hand-built C1 recipe to the caller's install function — the
 * same installer, the same progress screen, the same done card as a curated game.
 *
 * It promises nothing. The wording is fixed by the task: "Not tested here — it might not work."
 * Program names come from a real listing when one could be read (a zip's central directory, an
 * ISO's root), otherwise the parent types one.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { extensionOf, pickDefaultFile, gameFileCandidates, templatesForFile, TEMPLATE_LABEL, type ItemClass, type TryTemplate } from '../catalog/classify';
import {
  buildTryItRecipe,
  fetchWin31GuestSource,
  normalizeProgram,
  TryItError,
  type TryItRequest,
} from '../catalog/tryIt';
import type { Recipe, SourceFile } from '../catalog/types';
import { WIN95_OS_SOURCE, WIN98_OS_SOURCE } from '../catalog/win95Steps';
import { type ArchiveItemMetadata } from '../lib/archive';
import { peekItem, relayRangeReader, type ItemPeek } from '../catalog/peek';
import './add.css';

/** KB/MB/GB, same rule as the other admin screens (Library.tsx and Saves.tsx each keep their own). */
function formatSize(bytes: number): string {
  if (bytes < 128 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  return `${mb.toFixed(1)} MB`;
}

export interface TryItPanelProps {
  identifier: string;
  meta: ArchiveItemMetadata;
  klass: ItemClass;
  /** The peek that was already done to classify the item, for the file it peeked at. */
  peek?: ItemPeek | null;
  year?: number | null;
  title?: string;
  busy: boolean;
  onInstall: (recipe: Recipe) => void;
}

export function TryItPanel(props: TryItPanelProps): ReactNode {
  const candidates = useMemo(() => gameFileCandidates(props.meta.files), [props.meta.files]);
  const allowed = useMemo(() => {
    const set = new Set<TryTemplate>();
    for (const candidate of candidates) for (const template of candidate.templates) set.add(template);
    return props.klass.templates.filter((template) => set.has(template));
  }, [candidates, props.klass.templates]);

  const initialFile =
    candidates.find((candidate) => candidate.file.name === props.klass.defaultFile)?.file.name
    ?? pickDefaultFile(candidates, props.klass.templates[0] ?? 'dos')?.file.name
    ?? candidates[0]?.file.name
    ?? '';
  const [fileName, setFileName] = useState(initialFile);
  // The class decides the template, not the file's own extension order: an item classified
  // "Windows 3.1 CD" whose disc is a .zip opens on the Windows 3.1 template.
  const templatesForInitialFile =
    candidates.find((candidate) => candidate.file.name === initialFile)?.templates ?? [];
  const [template, setTemplate] = useState<TryTemplate>(
    props.klass.templates.find((entry) => templatesForInitialFile.includes(entry)) ?? 'dos',
  );
  const [program, setProgram] = useState(props.klass.defaultProgram ?? '');
  const [setupFirst, setSetupFirst] = useState(true);
  // The listing we have, and which file it belongs to. `peeking` is derived from that pair, so
  // selecting a file cannot leave a stale listing on screen.
  const [listing, setListing] = useState<{ file: string; peek: ItemPeek } | null>(
    props.peek !== null && props.peek !== undefined && props.peek.file === initialFile
      ? { file: initialFile, peek: props.peek }
      : null,
  );
  const [guest, setGuest] = useState<SourceFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);

  const fileCandidates = candidates.filter((candidate) => candidate.templates.includes(template));
  const chosen = candidates.find((candidate) => candidate.file.name === fileName) ?? null;
  const fileTemplates = chosen === null ? [] : templatesForFile(chosen.file.name, chosen.file.size);
  const canUseTemplate = chosen !== null && fileTemplates.includes(template);

  // Read the chosen file's own listing, so the program box can be a dropdown of real names.
  // Nothing is set synchronously here: the panel renders as "reading…" until the answer lands.
  useEffect(() => {
    const candidate = candidates.find((entry) => entry.file.name === fileName);
    if (candidate === undefined || fileName === '' || listing?.file === fileName) return;
    let mine = true;
    const wanted: ItemPeek = {
      ok: false,
      file: fileName,
      kind: 'none',
      members: [],
      exes: [],
      note: 'the file list could not be read',
      requests: 0,
      bytes: 0,
    };
    void Promise.resolve()
      .then(() => peekItem(fileName, relayRangeReader(props.identifier, candidate.file)))
      .then((result) => {
        if (mine) setListing({ file: fileName, peek: result });
      })
      .catch(() => {
        if (mine) setListing({ file: fileName, peek: wanted });
      });
    return () => {
      mine = false;
    };
  }, [fileName, candidates, props.identifier, listing]);

  // The Windows 3.1 guest is a second download from a second item; fetch its manifest entry
  // as soon as that template is in play, so the size line and the install both know it.
  useEffect(() => {
    if (template !== 'win31-cd' || guest !== null) return;
    void fetchWin31GuestSource()
      .then(setGuest)
      .catch((err: unknown) => setError(err instanceof TryItError ? err.message : 'Could not read the Windows 3.1 guest from Archive.org.'));
  }, [template, guest]);

  const peek = listing?.file === fileName ? listing.peek : null;
  const peeking = peek === null;

  const programChoices = useMemo(() => {
    const members = (peek?.members ?? []).filter((name) => /\.(exe|com|bat)$/i.test(name) && !name.endsWith('/'));
    const scored = members
      .map((name) => ({ name, score: (/(setup|install|start|play|main)/i.test(name) ? 0 : 1) + name.split('/').length / 10 }))
      .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
    return scored.slice(0, 40).map((entry) => entry.name);
  }, [peek]);

  const totalSize = (): number => {
    const game = chosen?.file.size ?? 0;
    if (template === 'win31-cd') return game + (guest?.size ?? 2_799_978) + 1470;
    if (template === 'win95-cd') return game + WIN95_OS_SOURCE.size;
    if (template === 'win98-cd') return game + WIN98_OS_SOURCE.size;
    return game;
  };

  const submit = (): void => {
    setError(null);
    let recipe: Recipe;
    try {
      if (!canUseTemplate) throw new TryItError(`${fileName} cannot be installed as ${TEMPLATE_LABEL[template]}.`);
      const request: TryItRequest = {
        identifier: props.identifier,
        meta: props.meta,
        fileName,
        template,
        program: template === 'win31-cd' && setupFirst ? 'd:\\setup' : program,
        setupFirst,
        title: props.title,
        year: props.year,
        win31Guest: guest ?? undefined,
      };
      recipe = buildTryItRecipe(request);
    } catch (err) {
      setError(err instanceof TryItError ? err.message : String(err instanceof Error ? err.message : err));
      return;
    }
    setInstalling(true);
    props.onInstall(recipe);
  };

  if (candidates.length === 0 || allowed.length === 0) return null;

  const ext = extensionOf(fileName);
  return (
    <section className="add__tryit" data-testid={`add-tryit-${props.identifier}`}>
      <p className="add__tryit-warning">Not tested here — it might not work. No save promise, no picture promise.</p>
      <div className="add__field">
        <label className="add__label" htmlFor={`add-tryit-file-${props.identifier}`}>
          File to install
        </label>
        <select
          id={`add-tryit-file-${props.identifier}`}
          className="add__input"
          data-testid={`add-tryit-file-${props.identifier}`}
          value={fileName}
          disabled={props.busy || installing}
          onChange={(event) => setFileName(event.target.value)}
        >
          {candidates.map((candidate) => (
            <option key={candidate.file.name} value={candidate.file.name}>
              {candidate.file.name} · {formatSize(candidate.file.size)}
            </option>
          ))}
        </select>
      </div>
      <div className="add__field">
        <label className="add__label" htmlFor={`add-tryit-template-${props.identifier}`}>
          Run it as
        </label>
        <select
          id={`add-tryit-template-${props.identifier}`}
          className="add__input"
          data-testid={`add-tryit-template-${props.identifier}`}
          value={template}
          disabled={props.busy || installing}
          onChange={(event) => setTemplate(event.target.value as TryTemplate)}
        >
          {allowed.map((entry) => (
            <option key={entry} value={entry}>
              {TEMPLATE_LABEL[entry]}
            </option>
          ))}
        </select>
        {!canUseTemplate ? (
          <p className="add__hint">
            A .{ext || '?'} file does not fit that template — {fileCandidates.length > 0 ? `try ${fileCandidates[0]!.file.name}.` : 'no file on this item does.'}
          </p>
        ) : null}
      </div>
      {template === 'win31-cd' || template === 'win95-cd' || template === 'win98-cd' ? (
        <label className="add__check">
          <input
            type="checkbox"
            data-testid={`add-tryit-setup-${props.identifier}`}
            checked={setupFirst}
            disabled={props.busy || installing}
            onChange={(event) => setSetupFirst(event.target.checked)}
          />{' '}
          Run SETUP from the CD first (the disc&apos;s own installer knows where the game goes)
        </label>
      ) : null}
      {template === 'win95-cd' && setupFirst ? (
        <p className="add__hint" data-testid={`add-tryit-win95-hint-${props.identifier}`}>
          The install boots Windows 95, runs <code>D:\SETUP</code> and presses Enter through its pages, then Windows starts the program below
          every time. That takes several minutes. Nothing is kept between sessions.
        </p>
      ) : null}
      {template === 'win98-cd' && setupFirst ? (
        <p className="add__hint" data-testid={`add-tryit-win98-hint-${props.identifier}`}>
          The install boots Windows 98, runs <code>D:\SETUP</code> and presses Enter through its pages, then Windows starts the program below
          every time. That takes several minutes. Nothing is kept between sessions.
        </p>
      ) : null}
      {template === 'win31-cd' && setupFirst ? (
        <p className="add__hint">
          First boot starts Windows 3.1 and then <code>D:\SETUP</code>. After it finishes, the game usually lives on C: and this install needs the
          program name to start it.
        </p>
      ) : (
        <div className="add__field">
          <label className="add__label" htmlFor={`add-tryit-program-${props.identifier}`}>
            Program to start
          </label>
          {programChoices.length > 0 ? (
            <select
              id={`add-tryit-program-${props.identifier}`}
              className="add__input"
              data-testid={`add-tryit-program-${props.identifier}`}
              value={programChoices.includes(program) ? program : ''}
              disabled={props.busy || installing}
              onChange={(event) => setProgram(event.target.value)}
            >
              <option value="">Type it below instead…</option>
              {programChoices.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          ) : (
            <input
              id={`add-tryit-program-${props.identifier}`}
              className="add__input add__input--mono"
              type="text"
              data-testid={`add-tryit-program-${props.identifier}`}
              placeholder={template === 'dos-cd' ? 'SETUP.EXE, or START/PLAY.EXE' : 'SETUP.EXE, or GAME/GAME.EXE'}
              disabled={props.busy || installing}
              value={program}
              onChange={(event) => setProgram(event.target.value)}
            />
          )}
          <p className="add__hint" data-testid={`add-tryit-listing-${props.identifier}`}>
            {peeking
              ? 'Reading the file list from Archive.org…'
              : peek === null
                ? `We could not read inside ${fileName} without downloading it, so type the program name.`
                : programChoices.length > 0
                  ? `${programChoices.length} program name(s) read out of ${fileName}${peek.kind === 'iso' && peek.volumeId ? `, disc ${peek.volumeId}` : ''}.`
                  : `${fileName} lists ${peek.members.length} file(s) and no .EXE/.COM/.BAT — type the program name.`}
          </p>
          {programChoices.length > 0 ? (
            <input
              className="add__input add__input--mono"
              type="text"
              aria-label="Program to start, typed"
              data-testid={`add-tryit-program-typed-${props.identifier}`}
              placeholder="or type another program name"
              disabled={props.busy || installing}
              value={programChoices.includes(program) ? '' : program}
              onChange={(event) => setProgram(event.target.value)}
            />
          ) : null}
        </div>
      )}
      <p className="add__hint" data-testid={`add-tryit-size-${props.identifier}`}>
        Downloads {formatSize(totalSize())}
        {template === 'win31-cd' ? ' (including the Windows 3.1 guest from Archive.org)' : ''}
        {template === 'win95-cd' ? ' (including Windows 95 from Archive.org)' : ''}
        {template === 'win98-cd' ? ' (including Windows 98 from Archive.org)' : ''} · installed as “
        {typeof props.meta.metadata.title === 'string' ? props.meta.metadata.title.trim() : props.identifier}”.
      </p>
      {error !== null ? (
        <p className="admin__error" data-testid={`add-tryit-error-${props.identifier}`}>
          {error}
        </p>
      ) : null}
      <div className="add__detail-actions">
        <button
          type="button"
          className="add__cta"
          data-testid={`add-tryit-install-${props.identifier}`}
          disabled={props.busy || installing || !canUseTemplate || normalizeProgram(program) === ''}
          onClick={submit}
        >
          {installing ? 'Starting…' : `Try it · install ${formatSize(totalSize())}`}
        </button>
      </div>
      <p className="add__shelf-note">It goes on the kids&apos; shelf as soon as it&apos;s installed, marked “Not tested yet”.</p>
    </section>
  );
}
