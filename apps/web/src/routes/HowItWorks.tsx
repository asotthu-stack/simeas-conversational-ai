import { StructuredPlaceholder } from "../components/StructuredPlaceholder";
import { t } from "../i18n";
import { useDocumentMeta } from "../useDocumentMeta";

export function HowItWorks() {
  useDocumentMeta(t("meta.howItWorks.title"), t("meta.howItWorks.description"));
  return (
    <StructuredPlaceholder
      heading={t("page.howItWorks.heading")}
      intro={t("page.howItWorks.intro")}
      sections={[
        { heading: t("page.howItWorks.section.dialog.heading"), body: t("page.howItWorks.section.dialog.body") },
        {
          heading: t("page.howItWorks.section.knowledge.heading"),
          body: t("page.howItWorks.section.knowledge.body"),
        },
        { heading: t("page.howItWorks.section.tools.heading"), body: t("page.howItWorks.section.tools.body") },
        {
          heading: t("page.howItWorks.section.automation.heading"),
          body: t("page.howItWorks.section.automation.body"),
        },
        {
          heading: t("page.howItWorks.section.decisions.heading"),
          body: t("page.howItWorks.section.decisions.body"),
        },
      ]}
    />
  );
}
