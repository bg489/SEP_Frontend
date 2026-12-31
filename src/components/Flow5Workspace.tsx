import { useEffect, useRef, useState } from "react";
import { useLocale } from "../localeContext";
import { administrationApi, type AdminOracle } from "../services/teamAdministration";
import type { TeamApiClient } from "../services/teamContracts";
import { Flow5Creator } from "./Flow5Creator";
import { Flow5Versions } from "./Flow5Versions";
import { Icon } from "./Icon";
import "./CampaignManagement.css";
import "./Flow3Campaigns.css";

type Props = { client: TeamApiClient; onNotify: (message: string) => void };

export function Flow5Workspace({ client, onNotify }: Props) {
  const vi = useLocale().locale === "vi";
  const [versions, setVersions] = useState<AdminOracle[]>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const reload = () => {
    setFailed(false);
    setVersions(undefined);
    setRevision(previous => previous + 1);
  };
  const activated = (version: AdminOracle) => {
    if (!heading.current) return;
    onNotify(vi ? "Đã kích hoạt Oracle v" + version.version + "." : "Oracle v" + version.version + " activated.");
    reload();
    heading.current.focus({ preventScroll: true });
    heading.current.scrollIntoView({ block: "start" });
  };

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(async () => {
      if (!live) return;
      const data = await administrationApi(client).oracles();
      if (!Array.isArray(data)) throw new Error("Invalid Oracle version list.");
      if (live) setVersions(data);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, revision]);

  return <section className="campaign-management flow3 flow5">
    <div className="cm-row">
      <div className="cm-heading">
        <h1 ref={heading} tabIndex={-1}>{vi ? "Quản lý Oracle" : "Oracle Management"}</h1>
      </div>
      {versions && <button className="btn btn-primary" type="button" onClick={() => {
        const create = document.getElementById("f5-create");
        create?.focus({ preventScroll: true });
        create?.scrollIntoView({ block: "start" });
      }}><Icon name="plus" size={16} />{vi ? "Oracle mới" : "New Oracle"}</button>}
    </div>
    {failed ? <div className="cm-row cm-empty" role="alert">
      {vi ? "Không tải được danh sách Oracle. Kiểm tra kết nối và quyền quản trị." : "Could not load Oracle versions. Check your connection and admin access."}
      <button type="button" className="btn btn-light" onClick={reload}>{vi ? "Thử lại" : "Retry"}</button>
    </div> : versions ? <>
      <Flow5Versions versions={versions} key={versions.length} />
      <Flow5Creator versions={versions} client={client} onCreated={version => setVersions([version, ...versions])}
        onActivated={activated} />
    </> :
      <div className="cm-row cm-empty" role="status"><i className="button-spinner" />
        {vi ? "Đang tải các phiên bản Oracle…" : "Loading Oracle versions…"}
      </div>}
  </section>;
}
