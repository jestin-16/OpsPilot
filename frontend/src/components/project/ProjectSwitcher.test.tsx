import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ProjectSwitcher } from './ProjectSwitcher';
import { useProject } from '../../context/ProjectContext';

const mockSelectProject = vi.fn();

vi.mock('../../context/ProjectContext', () => ({
  useProject: vi.fn(),
}));

vi.mock('./CreateProjectModal', () => ({
  CreateProjectModal: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? (
      <div role="dialog" aria-label="Create Project">
        <button type="button" onClick={onClose}>Close</button>
      </div>
    ) : null,
}));

describe('ProjectSwitcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useProject).mockReturnValue({
      projects: [
        { id: 1, projectName: 'OpsPilot Core', name: 'OpsPilot Core', environment: 'production', status: 'Active', createdAt: '2026-12-01T00:00:00Z' },
        { id: 2, projectName: 'Billing Worker', name: 'Billing Worker', environment: 'staging', status: 'Active', createdAt: '2026-12-02T00:00:00Z' },
      ] as never,
      projectsLoading: false,
      projectsError: null,
      currentProject: null,
      currentProjectId: null,
      selectProject: mockSelectProject,
      refreshProjects: vi.fn(),
    } as never);
  });

  it('renders topbar scope trigger with count and selects a project from popover', () => {
    render(
      <MemoryRouter>
        <ProjectSwitcher />
      </MemoryRouter>,
    );

    const trigger = screen.getByRole('button', { name: /Project scope: All Projects/i });
    expect(trigger).toBeInTheDocument();
    expect(screen.getByText('(2)')).toBeInTheDocument();

    fireEvent.click(trigger);

    const searchInput = screen.getByPlaceholderText(/Find project/i);
    fireEvent.change(searchInput, { target: { value: 'Billing' } });

    expect(screen.queryByText('OpsPilot Core')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Billing Worker'));

    expect(mockSelectProject).toHaveBeenCalledWith(2);
  });

  it('opens the create project modal from inside the scope menu', () => {
    render(
      <MemoryRouter>
        <ProjectSwitcher />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Project scope: All Projects/i }));
    fireEvent.click(screen.getByRole('button', { name: /Create new project/i }));
    expect(screen.getByRole('dialog', { name: /Create Project/i })).toBeInTheDocument();
  });
});
