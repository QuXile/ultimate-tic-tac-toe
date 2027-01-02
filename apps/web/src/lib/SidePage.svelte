<script lang="ts">
  import { getContext, type ComponentProps, type Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import SideDetail from './SideDetail.svelte';
  import { sideHost, type SideHost } from './sidePage';

  let { title, icon, width, library = false, clickOnly = false, trigger, children }: {
    title: string;
    icon: ComponentProps<typeof SideDetail>['icon'];
    width: number;
    library?: boolean;
    clickOnly?: boolean;
    trigger: Snippet<[HTMLButtonAttributes]>;
    children: Snippet<[() => void]>;
  } = $props();
  const key = $props.id();
  const parent = getContext<SideHost | undefined>(sideHost);
</script>

<SideDetail name={`page:${key}`} {title} {icon} {width} {trigger} {children} {parent}
  {clickOnly} placement={library ? 'workspace' : 'auto'} scroll={!library} {library}/>
