const ExcelJS = require('exceljs');
const fs = require('fs');
const csv = require('csv-parser');

const INPUT_FILE = 'output.csv';
const OUTPUT_FILE = 'timetable_formatted.xlsx';

// Map ข้อมูลให้เข้าใจง่าย
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const periods = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]; // 10 คาบมาตรฐาน

const loadData = () => {
    return new Promise((resolve, reject) => {
        const results = [];
        fs.createReadStream(INPUT_FILE)
            .pipe(csv())
            .on('data', (data) => results.push(data))
            .on('end', () => resolve(results))
            .on('error', (err) => reject(err));
    });
};

const generateExcel = async () => {
    console.log("📊 Generating beautiful Excel report...");
    const data = await loadData();
    
    // Group ข้อมูลตาม Group ID
    const scheduleByGroup = {};
    data.forEach(row => {
        if (!scheduleByGroup[row.group_id]) scheduleByGroup[row.group_id] = [];
        scheduleByGroup[row.group_id].push(row);
    });

    const workbook = new ExcelJS.Workbook();

    // สร้าง Sheet แยกตามกลุ่มเรียน
    for (const [groupId, schedule] of Object.entries(scheduleByGroup)) {
        const worksheet = workbook.addWorksheet(groupId);

        // --- 1. Header Styling ---
        worksheet.mergeCells('A1:K1'); // Merge หัวตาราง
        const titleCell = worksheet.getCell('A1');
        titleCell.value = `ตารางเรียน: ${groupId}`;
        titleCell.font = { name: 'Sarabun', size: 16, bold: true };
        titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
        titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDEBF7' } };

        // --- 2. Create Header Row (Periods) ---
        const headerRow = worksheet.getRow(2);
        headerRow.values = ['Day / Period', ...periods];
        headerRow.font = { bold: true };
        headerRow.alignment = { horizontal: 'center' };
        
        // --- 3. Setup Rows for Days ---
        days.forEach((day, index) => {
            const row = worksheet.getRow(index + 3);
            row.getCell(1).value = day; // Column แรกเป็นวัน
            row.getCell(1).font = { bold: true };
            row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
            row.height = 60; // เพิ่มความสูงให้ใส่รายละเอียดได้
        });

        // --- 4. Fill Data ---
        schedule.forEach(item => {
            // หา Row และ Column ที่ถูกต้อง
            const dayIndex = days.indexOf(formatDay(item.timeslot_id)); // ต้องแปลง timeslot_id เป็น Day (ในโค้ดจริงต้อง Map เอา หรือใช้ logic ง่ายๆ)
            // *หมายเหตุ: เนื่องจาก output.csv ไม่มี field 'day' โดยตรง (มีแต่ timeslot_id) 
            // เพื่อความแม่นยำ ผมจะสมมติ Logic การแปลงง่ายๆ หรือถ้าคุณใช้ output.csv จากโค้ด Python ก่อนหน้า มันจะมี column day ให้แล้ว
            // แต่ถ้ามาจาก node.js ที่ทำไปล่าสุด เราต้อง Map timeslot_id กลับเป็น Day/Period
            // (ในที่นี้ขออนุญาตใช้ Logic ง่ายๆ ว่า 1 วันมี 12 slot ตามไฟล์ timeslot.csv)
            
            const tid = parseInt(item.timeslot_id);
            const pIndex = (tid - 1) % 12; // Period 0-11
            const dIndex = Math.floor((tid - 1) / 12); // Day 0-4

            const rowNumber = dIndex + 3;
            const colNumber = pIndex + 2; // +2 เพราะ col 1 คือชื่อวัน

            if (rowNumber >= 3 && rowNumber <= 7 && colNumber >= 2 && colNumber <= 13) {
                const cell = worksheet.getRow(rowNumber).getCell(colNumber);
                const text = `${item.subject_id}\n(${item.teacher_id})\n[${item.room_id}]`;
                
                cell.value = text;
                cell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
                
                // Style: ใส่สีพื้นหลังแยกระหว่างทฤษฎี/ปฏิบัติ หรือตามใจชอบ
                cell.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: 'FFF2F2F2' } // สีเทาอ่อน
                };
                
                // Style: Border
                cell.border = {
                    top: { style: 'thin' },
                    left: { style: 'thin' },
                    bottom: { style: 'thin' },
                    right: { style: 'thin' }
                };
            }
        });

        // Auto width
        worksheet.columns.forEach(column => {
            column.width = 15;
        });
        worksheet.getColumn(1).width = 12; // ช่องวันไม่ต้องกว้างมาก
    }

    await workbook.xlsx.writeFile(OUTPUT_FILE);
    console.log(`✅ Report generated successfully: ${OUTPUT_FILE}`);
};

// Helper: แปลง Timeslot ID เป็น Day (ถ้าจำเป็น)
// แต่ใน Logic loop ข้างบนใช้ Math คำนวณเอาจาก ID 1-60 แล้ว
function formatDay(tid) {
    // Placeholder
}

generateExcel();