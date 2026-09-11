import { describe, expect, test } from 'bun:test';
import { AgendaEngine } from '../src/meetings/agenda-engine';

describe('EOS L10 Meeting Agenda Engine', () => {
  test('should create an EOS L10 agenda with 7 structured sections', () => {
    const agenda = AgendaEngine.createAgenda({
      userId: 'user_123',
      title: 'Weekly Leadership L10 Meeting',
      meetingType: 'l10',
    });

    expect(agenda.meetingType).toBe('l10');
    expect(agenda.status).toBe('planned');
    expect(agenda.sections.length).toBe(7);
    expect(agenda.sections[0].title).toBe('Good News / Segue');
    expect(agenda.sections[0].allocatedMinutes).toBe(5);
    expect(agenda.sections[5].title).toBe('IDS (Identify, Discuss, Solve)');
    expect(agenda.sections[5].allocatedMinutes).toBe(60);
    expect(agenda.sections[6].title).toBe('Conclude (Recap To-Dos & Rate 1-10)');
    expect(agenda.sections[6].allocatedMinutes).toBe(5);
  });

  test('should progress through sections, record notes, and transition status', () => {
    let agenda = AgendaEngine.createAgenda({
      userId: 'user_123',
      title: 'Standup Sync',
      meetingType: 'standup',
    });

    agenda = AgendaEngine.startMeeting(agenda);
    expect(agenda.status).toBe('in_progress');
    expect(agenda.startedAt).toBeDefined();

    // Advance section 0
    agenda = AgendaEngine.advanceSection(agenda, 'Completed sprint tasks A and B');
    expect(agenda.sections[0].isCompleted).toBe(true);
    expect(agenda.sections[0].notes).toBe('Completed sprint tasks A and B');
    expect(agenda.currentSectionIndex).toBe(1);

    // Advance section 1
    agenda = AgendaEngine.advanceSection(agenda, 'Starting work on calendar auth engine');
    expect(agenda.currentSectionIndex).toBe(2);

    // Advance final section 2
    agenda = AgendaEngine.advanceSection(agenda, 'No blockers');
    expect(agenda.status).toBe('completed');
    expect(agenda.completedAt).toBeDefined();
  });

  test('should add action items and record attendee ratings', () => {
    let agenda = AgendaEngine.createAgenda({
      userId: 'user_123',
      title: 'Leadership L10',
      meetingType: 'l10',
    });

    // Add action item
    const res = AgendaEngine.addActionItem(agenda, {
      task: 'Finalize Cloudflare D1 migrations',
      assigneeEmail: 'vlad@example.com',
      assigneeName: 'Vlad',
      dueDate: '2026-09-18',
    });
    agenda = res.updatedAgenda;

    expect(agenda.actionItems.length).toBe(1);
    expect(agenda.actionItems[0].task).toBe('Finalize Cloudflare D1 migrations');
    expect(agenda.actionItems[0].assigneeName).toBe('Vlad');

    // Record ratings
    agenda = AgendaEngine.recordRating(agenda, {
      attendeeEmail: 'vlad@example.com',
      score: 9,
      feedback: 'Great meeting cadence, resolved IDS on time',
    });
    agenda = AgendaEngine.recordRating(agenda, {
      attendeeEmail: 'teammate@example.com',
      score: 10,
    });

    expect(agenda.ratings.length).toBe(2);
  });

  test('should generate structured markdown and responsive HTML email recap', () => {
    let agenda = AgendaEngine.createAgenda({
      userId: 'user_123',
      title: 'Weekly Executive L10',
      meetingType: 'l10',
    });

    agenda = AgendaEngine.startMeeting(agenda);
    agenda = AgendaEngine.advanceSection(agenda, 'All green on sales numbers');
    agenda = AgendaEngine.addActionItem(agenda, {
      task: 'Deploy calendar router to Cloudflare Worker',
      assigneeName: 'Alex',
    }).updatedAgenda;

    agenda = AgendaEngine.recordRating(agenda, { attendeeEmail: 'alex@example.com', score: 9 });
    agenda = AgendaEngine.recordRating(agenda, { attendeeEmail: 'vlad@example.com', score: 9 });
    agenda = AgendaEngine.completeMeeting(agenda);

    const summary = AgendaEngine.generateSummary(agenda);

    expect(summary.averageRating).toBe(9);
    expect(summary.markdownContent).toContain('# Meeting Summary: Weekly Executive L10');
    expect(summary.markdownContent).toContain('Deploy calendar router to Cloudflare Worker');
    expect(summary.htmlContent).toContain('Weekly Executive L10');
    expect(summary.htmlContent).toContain('9 / 10');
    expect(summary.htmlContent).toContain('Deploy calendar router to Cloudflare Worker');
  });
});
