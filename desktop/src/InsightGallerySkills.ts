import type {AgentSkill} from "./AgentSkills";
import {galleryCommand} from "./InsightGalleryContext";

export type InsightGallerySkill = Pick<AgentSkill, "name" | "title" | "description">;

export async function loadInsightGallerySkills(): Promise<InsightGallerySkill[]> {
  const {skills} = await galleryCommand<{skills: AgentSkill[]}>({action: "skills"});
  return skills
    .filter(skill => skill.available === true && skill.allowImplicitInvocation === true)
    .map(({name, title, description}) => ({name, title, description}));
}
