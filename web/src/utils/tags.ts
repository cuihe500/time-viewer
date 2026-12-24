import { TAG_COLOR_CSS, UNTAGGED_COLOR_CSS } from "../types/timeviewer.ts";
import type { Tag, TagColor } from "../types/timeviewer.ts";

export interface TagGroup {
  parent: Tag;
  children: Tag[];
}

export interface HierarchicalTagOption {
  value: string;
  label: string;
  title: string;
  dotColor?: string;
  depth: 0 | 1;
}

export function getTagParentId(tag: Tag | null | undefined): string {
  return tag?.parentId?.trim() ?? "";
}

export function isSubTag(tag: Tag | null | undefined): boolean {
  return Boolean(getTagParentId(tag));
}

export function getTopLevelTags(tags: Tag[]): Tag[] {
  return tags.filter((t) => !getTagParentId(t));
}

export function getChildTags(tags: Tag[], parentId: string): Tag[] {
  if (!parentId) return [];
  return tags.filter((t) => getTagParentId(t) === parentId);
}

export function getParentTag(tags: Tag[], tag: Tag | null | undefined): Tag | null {
  const pid = getTagParentId(tag);
  if (!pid) return null;
  return tags.find((t) => t.id === pid) ?? null;
}

export function buildTagGroups(tags: Tag[]): TagGroup[] {
  const topLevel = getTopLevelTags(tags);
  const childrenByParent = new Map<string, Tag[]>();
  for (const tg of tags) {
    const pid = getTagParentId(tg);
    if (!pid) continue;
    const list = childrenByParent.get(pid);
    if (list) list.push(tg);
    else childrenByParent.set(pid, [tg]);
  }
  const groups: TagGroup[] = topLevel.map((parent) => ({
    parent,
    children: childrenByParent.get(parent.id) ?? [],
  }));
  const knownTop = new Set(topLevel.map((t) => t.id));
  for (const tg of tags) {
    const pid = getTagParentId(tg);
    if (pid && !knownTop.has(pid)) {
      groups.push({ parent: tg, children: [] });
    }
  }
  return groups;
}

export function orderTagsHierarchically(tags: Tag[]): Tag[] {
  const ordered: Tag[] = [];
  for (const group of buildTagGroups(tags)) {
    ordered.push(group.parent);
    ordered.push(...group.children);
  }
  return ordered;
}

export function getTagEffectiveColor(tags: Tag[], tag: Tag | null | undefined): TagColor | null {
  if (!tag) return null;
  const parent = getParentTag(tags, tag);
  return parent ? parent.color : tag.color;
}

export function getTagFullPath(tags: Tag[], tag: Tag | null | undefined): string {
  if (!tag) return "";
  const parent = getParentTag(tags, tag);
  return parent ? `${parent.name} / ${tag.name}` : tag.name;
}

export function resolveRootTagId(tags: Tag[], tagId: string): string {
  if (!tagId) return "";
  const tag = tags.find((t) => t.id === tagId);
  if (!tag) return "";
  const pid = getTagParentId(tag);
  if (!pid) return tag.id;
  const parent = tags.find((t) => t.id === pid);
  return parent ? parent.id : tag.id;
}

export function matchesTagFilter(tags: Tag[], itemTagId: string, filterTagId: string): boolean {
  if (filterTagId === "all") return true;
  if (filterTagId === "") return itemTagId === "";
  if (itemTagId === filterTagId) return true;
  const itemTag = tags.find((t) => t.id === itemTagId);
  return Boolean(itemTag && getTagParentId(itemTag) === filterTagId);
}

export function getTagDescendantIds(tags: Tag[], tagId: string): string[] {
  const target = tags.find((t) => t.id === tagId);
  if (!target) return [];
  if (getTagParentId(target)) return [target.id];
  return [target.id, ...getChildTags(tags, target.id).map((c) => c.id)];
}

export function buildHierarchicalTagSelectOptions(
  tags: Tag[],
  opts: {
    includeAll?: boolean;
    allLabel?: string;
    includeUntagged?: boolean;
    untaggedLabel?: string;
    untaggedFirst?: boolean;
  } = {},
): HierarchicalTagOption[] {
  const {
    includeAll = false,
    allLabel = "全部标签",
    includeUntagged = false,
    untaggedLabel = "无标签",
    untaggedFirst = false,
  } = opts;
  const result: HierarchicalTagOption[] = [];
  if (includeAll) {
    result.push({
      value: "all",
      label: allLabel,
      title: allLabel,
      depth: 0,
    });
  }
  const untaggedOption: HierarchicalTagOption = {
    value: "",
    label: untaggedLabel,
    title: untaggedLabel,
    dotColor: UNTAGGED_COLOR_CSS,
    depth: 0,
  };
  if (includeUntagged && untaggedFirst) {
    result.push(untaggedOption);
  }
  for (const { parent, children } of buildTagGroups(tags)) {
    const parentCss = TAG_COLOR_CSS[parent.color] ?? TAG_COLOR_CSS.blue;
    result.push({
      value: parent.id,
      label: parent.name,
      title: parent.name,
      dotColor: parentCss,
      depth: 0,
    });
    for (const child of children) {
      result.push({
        value: child.id,
        label: child.name,
        title: `${parent.name} / ${child.name}`,
        dotColor: parentCss,
        depth: 1,
      });
    }
  }
  if (includeUntagged && !untaggedFirst) {
    result.push(untaggedOption);
  }
  return result;
}
