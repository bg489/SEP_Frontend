import { useRef, useState, type FormEvent } from "react";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useLocale } from "../localeContext";
import {
  activateVersion, confirmedVersion, createVersion, enabledCount, newDraft, ruleIds,
} from "../services/flow5Oracles";
import type { AdminOracle } from "../services/teamAdministration";
import type { TeamApiClient } from "../services/teamContracts";
import { Flow5Rules } from "./Flow5Rules";
import { Icon } from "./Icon";
import "./Flow5Creator.css";

type Props = {
  client: TeamApiClient;
  versions: AdminOracle[];
  onCreated: (version: AdminOracle) => void;
  onActivated: (version: AdminOracle) => void;
};

export function Flow5Creator({ client, versions, onCreated, onActivated }: Props) {
  const vi = useLocale().locale === "vi";
  const [draft, setDraft] = useState(newDraft);
  const [saved, setSaved] = useState<AdminOracle>();
  const [error, setError] = useState<"name" | "create" | "mismatch" | "activate">();
  const action = useAsyncAction();
  const name = useRef<HTMLInputElement>(null);
  const active = versions.find(version => version.isActive);
  const messages = {
    name: vi ? "Nhập tên Oracle." : "Enter an Oracle name.",
    create: vi ? "Chưa xác nhận được việc tạo phiên bản. Hãy kiểm tra danh sách trước khi thử lại."
      : "Creation could not be confirmed. Check the version list before trying again.",
    mismatch: vi ? "Phiên bản trả về không khớp với cấu hình đã gửi. Đã dừng trước bước kích hoạt."
      : "The saved version did not match the requested configuration. Activation was skipped.",
    activate: vi ? "Đã tạo phiên bản v" + saved?.version + ". Chưa xác nhận được việc kích hoạt. Bạn có thể thử lại trên cùng phiên bản."
      : "Version v" + saved?.version + " was created. Activation was not confirmed. Retry to activate this version.",
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action.pending) return;
    const invalid = event.currentTarget.querySelector<HTMLInputElement>('input[type="number"][aria-invalid=true]');
    if (invalid) { invalid.focus(); return; }
    if (!draft.name.trim()) { setError("name"); name.current?.focus(); return; }
    setError(undefined);
    void action.run("activate", async () => {
      let version = saved;
      if (!version) {
        try {
          version = await createVersion(client, draft, active);
        } catch {
          setError("create");
          return;
        }
        if (!confirmedVersion(version, draft, active) || versions.some(item => item.id === version?.id)) {
          setError("mismatch");
          return;
        }
        onCreated(version);
      }
      try {
        await activateVersion(client, version.id);
      } catch {
        setSaved(version);
        setError("activate");
        return;
      }
      onActivated(version);
    });
  }

  return <form className="f3-card f5-creator" aria-labelledby="f5-create" noValidate onSubmit={submit} aria-busy={action.pending}>
    <div className="cm-row">
      <h2 id="f5-create" tabIndex={-1}>{vi ? "Tạo Oracle mới" : "Create new Oracle"}</h2>
      <span className="cm-badge">{enabledCount(draft)} / {ruleIds.length} {vi ? "đã bật" : "enabled"}</span>
    </div>
    <fieldset disabled={action.pending || !!saved}>
      <Flow5Rules value={draft} onChange={setDraft} />
      <label className="f5-name">
        {vi ? "Tên" : "Name"}
        <input ref={name} name="name" required maxLength={120} autoComplete="off"
          placeholder={vi ? "Nhập tên Oracle" : "Enter an Oracle name"} value={draft.name}
          aria-invalid={error === "name"} aria-describedby={error === "name" ? "f5-error" : undefined}
          onChange={e => { setDraft({ ...draft, name: e.target.value }); setError(undefined); }} />
      </label>
    </fieldset>
    {error && <div role="alert" className="f5-error" id="f5-error">{messages[error]}</div>}
    <div className="cm-row f5-submit">
      <p>{vi ? "Phiên bản mới sẽ được dùng mặc định cho các chiến dịch mới." : "The new version will be the default for new campaigns."}</p>
      <div className="cm-actions">
        {saved && <button type="button" className="btn btn-light" disabled={action.pending}
          onClick={() => { setDraft(newDraft()); setSaved(undefined); setError(undefined); }}>
          {vi ? "Tạo bản khác" : "Start over"}
        </button>}
        <button type="submit" className="btn btn-primary" disabled={action.pending}>
          {action.pending ? <i className="button-spinner" /> : <Icon name="check" size={17} />}
          {action.pending ? vi ? "Đang kích hoạt…" : "Activating…" : saved ? vi ? "Thử kích hoạt lại" : "Retry activation"
            : vi ? "Kích hoạt" : "Activate"}
        </button>
      </div>
    </div>
  </form>;
}
