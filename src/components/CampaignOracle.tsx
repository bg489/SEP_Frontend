import { useLocale } from "../localeContext";
import type { OracleConfig } from "../services/teamOperations";
import { Icon } from "./Icon";
import { OracleSummary } from "./TeamScenarioOracleRules";
import "./TeamScenarioConditions.css";
import "./CampaignOracle.css";

export function CampaignOracle({ oracle }: { oracle: OracleConfig }) {
  const vi = useLocale().locale === "vi";

  return <section className="team-conditions cm-oracle" aria-label="Oracle">
    <h2><Icon name="oracles" size={19} />Oracle</h2>
    <OracleSummary oracle={oracle} note={vi
      ? "Chiến dịch sử dụng phiên bản Oracle này để xếp hạng và chấm kết quả."
      : "This campaign uses the same Oracle for ranking and evaluation."} />
  </section>;
}
