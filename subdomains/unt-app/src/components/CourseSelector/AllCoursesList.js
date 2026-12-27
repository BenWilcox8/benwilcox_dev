import React, { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppContext } from '../../contexts/AppContext';
import CourseItem from './CourseItem';
import { VariableSizeList as List } from 'react-window';
import AutoSizer from 'react-virtualized-auto-sizer';

// Defined outside the list: a component made inside it is a new type on every
// render, which remounts every row and drops the focus inside it.
const Row = ({ index, style, data: { items, onUse } }) => {
    const item = items[index];
    if (item.type === 'separator') {
        return (
            <div style={style}>
                <hr className="my-1 border-gray-400" />
            </div>
        );
    }
    return (
        <div style={style} data-course-id={item.data.main_course_id}>
            <CourseItem course={item.data} onUse={onUse} />
        </div>
    );
};

const AllCoursesList = () => {
    const { filteredCourses, pinnedCourses } = useContext(AppContext);
    const listRef = useRef(null);
    const containerRef = useRef(null);
    // The control the keyboard used, until focus is confirmed to be on it again.
    const [refocus, setRefocus] = useState(null);

    const items = useMemo(() => {
        const pinnedCourseIds = new Set(pinnedCourses.map(c => c.main_course_id));
        const unpinnedFiltered = filteredCourses.filter(c => !pinnedCourseIds.has(c.main_course_id));
    
        // The pinned courses come first and the separator alone divides them
        // from the rest. They carry no label of their own.
        const combined = [];
        if (pinnedCourses.length > 0) {
          combined.push(...pinnedCourses.map(c => ({ type: 'course', data: c, pinned: true })));
          combined.push({ type: 'separator' });
        }
        combined.push(...unpinnedFiltered.map(c => ({ type: 'course', data: c })));

        return combined;
      }, [filteredCourses, pinnedCourses]);

      const getItemSize = index => {
        const item = items[index];
        if (item.type === 'separator') return 10; // Height for separator
        return 40; // Height for course item
      };

    useLayoutEffect(() => {
        if(listRef.current){
            // reset cache so rows are re-measured and re-rendered when data shape changes
            listRef.current.resetAfterIndex(0, true);
        }
    }, [items]);

    // A key sends a click with no click count. A mouse click must leave the
    // list where the reader scrolled it.
    const rememberKeyboardControl = (event) => {
        const row = event.target.closest('[data-course-id]');
        if (event.detail !== 0 || !row) return;
        setRefocus({
            courseId: Number(row.dataset.courseId),
            selector: event.target.closest('.pin-button') ? '.pin-button' : '.course-item-text',
            attempt: 0,
        });
    };

    // Pinning or unpinning a course replaces its row, and the list draws only
    // the rows near the ones on screen, so the focused element is gone. The new
    // row may need a scroll to exist, which takes another render, and its pin
    // button exists only once focus is back in the row. So this runs again until
    // the control has focus. Declared after the size reset above, so the scroll
    // is measured against the new order.
    useLayoutEffect(() => {
        if (!refocus) return;
        const index = items.findIndex(item => item.data?.main_course_id === refocus.courseId);
        // A search can leave out a course that was listed only for being pinned.
        if (index < 0 || refocus.attempt > 2) {
            setRefocus(null);
            return;
        }
        listRef.current.scrollToItem(index, 'smart');
        const row = containerRef.current.querySelector(`[data-course-id="${refocus.courseId}"]`);
        const control = row?.querySelector(refocus.selector);
        if (control) {
            control.focus();
            setRefocus(null);
            return;
        }
        row?.querySelector('.course-item-text').focus();
        setRefocus({ ...refocus, attempt: refocus.attempt + 1 });
    }, [refocus, items]);

    return (
        <div className="all-courses-list" ref={containerRef}>
            <AutoSizer>
                {({ height, width }) => (
                    <List
                        ref={listRef}
                        height={height}
                        itemCount={items.length}
                        itemSize={getItemSize}
                        itemData={{ items, onUse: rememberKeyboardControl }}
                        width={width}
                        overscanCount={50}
                        itemKey={(index) => {
                            const item = items[index];
                            // A course that is pinned or unpinned gets a new row. Firefox
                            // sends no mouseleave from a row moved under the pointer, so
                            // a row moved instead would keep its hover look.
                            if(item.type === 'course') return `${item.pinned ? 'pinned' : 'course'}-${item.data.main_course_id}`;
                            return `separator-${index}`;
                        }}
                    >
                        {Row}
                    </List>
                )}
            </AutoSizer>
        </div>
    );
};

export default AllCoursesList;
