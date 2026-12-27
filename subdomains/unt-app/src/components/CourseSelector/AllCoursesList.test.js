import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import Papa from 'papaparse';
import { AppProvider } from '../../contexts/AppContext';
import useDatabase from '../../hooks/useDatabase';
import CourseSelector from './CourseSelector';

// Source of the intent: the maintainer's request that Enter or Space on a course
// of the Course Selector list, or on its pin button, leaves keyboard focus on
// that course.
//
// The provider is the real one over a real SQLite database, because what moves a
// row is the app's own pinning: an added course is pinned to the top by default.

jest.mock('../../hooks/useDatabase');
jest.mock('papaparse', () => ({ parse: jest.fn() }));
// jsdom lays nothing out, so the list gets the box the layout would give it.
jest.mock('react-virtualized-auto-sizer', () => ({ children }) => children({ height: 400, width: 300 }));

const initSqlJs = require('sql.js/dist/sql-asm.js');

const SCHEMA = `
CREATE TABLE MainCourses (main_course_id INTEGER PRIMARY KEY, course_code TEXT, course_name TEXT);
CREATE TABLE AllCatalog (
    main_catalog_id INTEGER PRIMARY KEY, main_course_id INTEGER, course_code TEXT, course_name TEXT,
    catalog_code TEXT, catalog_year INTEGER, catalog_type TEXT, course_link TEXT, course_scraped BOOLEAN,
    course_hours TEXT, course_description TEXT, course_specific_hours TEXT, course_prerequisites TEXT,
    course_fees TEXT, course_other TEXT);
CREATE TABLE Faculty (
    main_faculty_id INTEGER PRIMARY KEY, faculty_name TEXT, faculty_title TEXT,
    faculty_department TEXT, faculty_college TEXT, faculty_link TEXT,
    faculty_former BOOLEAN, faculty_last_seen TEXT);
CREATE TABLE AllOfferings (
    main_offer_id INTEGER PRIMARY KEY, main_catalog_id INTEGER, main_faculty_id INTEGER, year INTEGER,
    broad_semester TEXT, specific_semester TEXT, full_course_name TEXT, course_name TEXT,
    link_to_highlight TEXT);
`;

// The first 70 rows of MainCourses in the shipped database. The list draws the
// rows it shows and 50 more, so this is long enough for a row to fall outside.
const COURSES = require('./catalogCourses.fixture.json');

let SQL;

beforeAll(async () => {
    SQL = await initSqlJs();
});

let db;

beforeEach(() => {
    db = new SQL.Database();
    db.run(SCHEMA);
    COURSES.forEach((course) => {
        db.run('INSERT INTO MainCourses VALUES (?, ?, ?)', course);
    });
    useDatabase.mockReturnValue({ db, loading: false, error: null, progress: 100 });
    Papa.parse.mockImplementation((url, { complete }) => complete({ data: [] }));
});

afterEach(() => {
    db.close();
    window.history.pushState({}, '', '/');
});

const addName = (code) => new RegExp(`^Add ${code} - `);

const renderSelector = async (search = '') => {
    window.history.pushState({}, '', `/${search}`);
    render(<AppProvider><CourseSelector /></AppProvider>);
    await screen.findByRole('button', { name: addName('AARS 6800') }, { timeout: 4000 });
};

// The box of the list that scrolls, which has no role of its own.
const scroller = () => document.querySelector('.all-courses-list').firstChild;
// jsdom lays nothing out and keeps no scroll position, so the box is given one.
const scrollTo = (scrollTop) => {
    Object.defineProperties(scroller(), {
        scrollTop: { writable: true, value: scrollTop },
        scrollHeight: { value: 40 * COURSES.length },
        clientHeight: { value: 400 },
    });
    fireEvent.scroll(scroller());
};

const addButton = (code) => screen.getByRole('button', { name: addName(code) });
const pinButton = (code) => screen.getByRole('button', { name: `Pin ${code}` });
const listed = () => screen.getAllByRole('button', { name: /^Add / })
    .map((button) => button.getAttribute('aria-label').split(' - ')[0].slice('Add '.length));

// What a browser does for Enter or Space on the focused element. jsdom sends no
// click of its own for a key on a real button, so the pin gets that click here:
// a click from a key has a detail of 0.
const press = async (key) => {
    const target = document.activeElement;
    await act(async () => {
        if (target.tagName === 'BUTTON') {
            fireEvent.click(target, { detail: 0 });
        } else {
            fireEvent.keyDown(target, { key });
            fireEvent.keyUp(target, { key });
        }
    });
};

const focus = (element) => act(() => { element.focus(); });

describe('keyboard focus in the Course Selector list', () => {
    it.each([['Enter', 'Enter'], ['Space', ' ']])(
        'stays on a course that %s adds and pins to the top', async (_, key) => {
            await renderSelector();
            focus(addButton('AARS 6820'));

            await press(key);

            expect(listed()[0]).toBe('AARS 6820');
            expect(addButton('AARS 6820')).toHaveFocus();
        });

    it('stays on a course that is added with Auto Pin off', async () => {
        await renderSelector();
        fireEvent.click(screen.getByRole('checkbox', { name: 'Auto Pin Courses' }));
        focus(addButton('AARS 6820'));

        await press('Enter');

        expect(listed()[0]).toBe('AARS 6800');
        expect(addButton('AARS 6820')).toHaveFocus();
    });

    it('stays on the pin button as it pins a course and then unpins it', async () => {
        await renderSelector();
        focus(addButton('AARS 6820'));
        focus(pinButton('AARS 6820'));

        await press('Enter');
        expect(listed()[0]).toBe('AARS 6820');
        expect(pinButton('AARS 6820')).toHaveFocus();

        await press('Enter');
        expect(listed()[0]).toBe('AARS 6800');
        expect(pinButton('AARS 6820')).toHaveFocus();
    });

    it('follows a course added far down the list to the top, where it is pinned', async () => {
        await renderSelector();
        scrollTo(2400);
        focus(addButton('ACCT 5780'));

        await press('Enter');

        expect(listed()[0]).toBe('ACCT 5780');
        expect(addButton('ACCT 5780')).toHaveFocus();
        expect(scroller().scrollTop).toBe(0);
    });

    it('follows a course that unpinning sends far back down the list', async () => {
        // Course 65 is ACCT 5780, opened here as a share link pins it.
        await renderSelector('?pinned=65');
        await screen.findByRole('button', { name: 'Pin ACCT 5780', pressed: true });
        focus(addButton('ACCT 5780'));
        focus(pinButton('ACCT 5780'));

        await press('Enter');

        expect(pinButton('ACCT 5780')).toHaveFocus();
        expect(pinButton('ACCT 5780')).toHaveAttribute('aria-pressed', 'false');
    });

    it('does not scroll the list after a mouse click', async () => {
        await renderSelector();
        scrollTo(2400);

        await act(async () => { fireEvent.click(addButton('ACCT 5780'), { detail: 1 }); });

        // The course went to the top; the reader stays where they were.
        expect(addButton('ACCT 5800')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: addName('ACCT 5780') })).toBeNull();
    });

    // Firefox sends no mouseleave from a row that moves under the pointer, so a
    // row that crosses between the pinned courses and the rest must start over.
    it('leaves no hover look on a course the mouse pins or unpins', async () => {
        await renderSelector();
        const row = () => addButton('AARS 6820').closest('li');
        const clickUnderPointer = async (element) => {
            await act(async () => { fireEvent.click(element(), { detail: 1 }); });
        };

        fireEvent.mouseEnter(row());
        await clickUnderPointer(() => addButton('AARS 6820'));

        expect(listed()[0]).toBe('AARS 6820');
        expect(row()).not.toHaveClass('hover-highlight');

        fireEvent.mouseEnter(row());
        fireEvent.mouseEnter(pinButton('AARS 6820'));
        await clickUnderPointer(() => pinButton('AARS 6820'));

        expect(listed()[0]).toBe('AARS 6800');
        expect(screen.queryByRole('button', { name: 'Pin AARS 6820' })).toBeNull();
    });
});
