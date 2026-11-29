import { ResponsiveImage } from "../components/ResponsiveImage";
import { StructuredPlaceholder } from "../components/StructuredPlaceholder";
import { t } from "../i18n";
import { useDocumentMeta } from "../useDocumentMeta";
import styles from "./About.module.css";

export function About() {
  useDocumentMeta(t("meta.about.title"), t("meta.about.description"));
  return (
    <StructuredPlaceholder
      heading={t("page.about.heading")}
      intro={t("page.about.intro")}
      sections={[
        { heading: t("page.about.section.project.heading"), body: t("page.about.section.project.body") },
        { heading: t("page.about.section.role.heading"), body: t("page.about.section.role.body") },
        {
          heading: t("page.about.section.profile.heading"),
          body: t("page.about.section.profile.body"),
          before: (
            <ResponsiveImage
              group="about"
              name="about"
              widths={[480, 960]}
              sizes="(min-width: 768px) 480px, 60vw"
              width={960}
              height={549}
              alt={t("home.profile.imageAlt")}
              className={styles.profileImage}
            />
          ),
        },
        {
          heading: t("page.about.section.qualification.heading"),
          body: t("page.about.section.qualification.body"),
        },
        { heading: t("page.about.section.contact.heading"), body: t("page.about.section.contact.body") },
      ]}
    />
  );
}
