export type UpdateTarget = 'items' | 'visitors' | 'hearts' | 'reservations';
export type WorkspaceUpdate = {
  id: string;
  date: string;
  title: string;
  body: string[];
  action?: { label: string; target: UpdateTarget };
};
