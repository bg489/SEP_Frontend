import { useState } from "react";
import { useLocale } from "../localeContext";
import { CampaignPager } from "../components/CampaignPicker";

export function usePages<T>(items: T[], size = 5) {
  const [index, setIndex] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(index, pages - 1);
  const vi = useLocale().locale === "vi";
  return {
    rows: items.slice(page * size, (page + 1) * size),
    offset: page * size,
    setPage: setIndex,
    pager: <CampaignPager label={vi ? "Phân trang" : "Pagination"} index={page} pages={pages} onSelect={setIndex} />,
  };
}
