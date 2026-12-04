import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import PDFDocument from "pdfkit";
import { resolveStoragePath } from "./file-storage.js";

function safeText(value, fallback = "No especificado") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function addSection(doc, heading, content) {
  if (doc.y > 690) doc.addPage();
  doc.moveDown(0.65);
  doc.font("Helvetica-Bold").fontSize(11).fillColor("#164E63").text(heading);
  doc.moveDown(0.2);
  doc.font("Helvetica").fontSize(9.5).fillColor("#222222").text(safeText(content), {
    width: 480,
    align: "justify",
    lineGap: 2
  });
}

function addPoint(doc, point, index) {
  if (doc.y > 650) doc.addPage();
  doc.moveDown(0.8);
  doc.font("Helvetica-Bold").fontSize(11).fillColor("#164E63")
    .text(`Punto ${index + 1}: ${safeText(point.pointCode)}`);
  doc.font("Helvetica").fontSize(9.5).fillColor("#222222");
  doc.text(`Coordenadas: ${point.latitude ?? "N/D"}, ${point.longitude ?? "N/D"}`);
  doc.text(`Profundidad estimada: ${point.estimatedDepthM ?? "N/D"} m`);
  doc.text(`Punto recomendado: ${point.isRecommended ? "Sí" : "No"}`);
  addSection(doc, "Descripción del subsuelo", point.subsurfaceDescription);
  addSection(doc, "Potencial e indicios de agua", point.waterPotentialNotes);
  addSection(doc, "Riesgos y observaciones", point.riskNotes);
  addSection(doc, "Recomendación técnica", point.recommendation);
}

export async function generateStudyReportPdf({ report, study, points, images, outputRelativePath }) {
  const outputPath = resolveStoragePath(outputRelativePath);
  await fsp.mkdir(path.dirname(outputPath), { recursive: true });

  await new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 52, right: 55, bottom: 52, left: 55 },
      info: {
        Title: `Informe ${study.studyCode} - SOIL-MEX`,
        Author: "SOIL-MEX",
        Subject: "Estudio de localización de agua"
      }
    });
    const stream = fs.createWriteStream(outputPath, { flags: "w" });
    doc.pipe(stream);
    stream.on("finish", resolve);
    stream.on("error", reject);
    doc.on("error", reject);

    const statusLabel = report.status === "APPROVED"
      ? "INFORME APROBADO"
      : report.status === "IN_REVIEW" ? "INFORME EN REVISIÓN" : "BORRADOR - NO APROBADO";

    doc.rect(0, 0, 595, 112).fill("#164E63");
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(18)
      .text("SOIL-MEX", 55, 38, { characterSpacing: 1.2 });
    doc.font("Helvetica").fontSize(9).text("LOCALIZACIÓN, PERFORACIÓN Y EQUIPAMIENTO DE POZOS", 55, 66);
    doc.fillColor("#B91C1C").font("Helvetica-Bold").fontSize(9)
      .text(statusLabel, 55, 128);

    doc.fillColor("#111827").font("Helvetica-Bold").fontSize(19)
      .text("Informe de estudio de localización de agua", 55, 150, { width: 480 });
    doc.moveDown(0.8);
    doc.font("Helvetica").fontSize(10).fillColor("#333333");
    doc.text(`Folio: ${study.studyCode}`);
    doc.text(`Cliente: ${study.customerName}`);
    doc.text(`Predio: ${study.siteName}`);
    doc.text(`Ubicación: ${[study.siteAddress, study.municipality, study.state].filter(Boolean).join(", ") || "No especificada"}`);
    doc.text(`Fecha del estudio: ${study.studyDate ? new Date(study.studyDate).toLocaleDateString("es-MX", { timeZone: "UTC" }) : "No especificada"}`);
    doc.text(`Especialista responsable: ${study.specialistName || "No asignado"}`);
    doc.text(`Versión del informe: ${report.versionNumber}`);

    addSection(doc, "Objetivo del estudio", report.objectiveText);
    addSection(doc, "Metodología", report.methodologyText);
    addSection(doc, "Interpretación técnica", report.interpretationText);
    addSection(doc, "Hallazgos", report.findingsText);
    addSection(doc, "Recomendaciones", report.recommendationsText);
    addSection(doc, "Conclusión", report.conclusionText);

    if (points.length) {
      doc.addPage();
      doc.font("Helvetica-Bold").fontSize(15).fillColor("#164E63").text("Puntos de estudio y comparación");
      points.forEach((point, index) => addPoint(doc, point, index));
    }

    const imageRecords = images.filter((image) => ["image/jpeg", "image/png"].includes(image.mimeType));
    if (imageRecords.length) {
      doc.addPage();
      doc.font("Helvetica-Bold").fontSize(15).fillColor("#164E63").text("Evidencias originales del equipo de localización");
      doc.moveDown(0.6);
      for (const image of imageRecords) {
        const relativePath = image.storagePath;
        const imagePath = resolveStoragePath(relativePath);
        if (!fs.existsSync(imagePath)) continue;
        if (doc.y > 470) doc.addPage();
        doc.font("Helvetica-Bold").fontSize(9).fillColor("#222222")
          .text(`${image.pointCode} - ${safeText(image.caption, image.fileName)}`);
        doc.moveDown(0.25);
        try {
          doc.image(imagePath, { fit: [470, 330], align: "center" });
        } catch {
          doc.font("Helvetica").fontSize(8).fillColor("#991B1B")
            .text(`No fue posible insertar la imagen ${image.fileName}. El archivo original se conserva en el expediente.`);
        }
        doc.moveDown(0.7);
      }
    }

    doc.addPage();
    doc.font("Helvetica-Bold").fontSize(12).fillColor("#164E63").text("Observaciones y alcance del informe");
    doc.moveDown(0.4);
    doc.font("Helvetica").fontSize(9.5).fillColor("#222222").text(
      "La interpretación y las recomendaciones de este documento corresponden al especialista responsable y se basan en la información y evidencias registradas para este estudio. Las estimaciones presentadas no constituyen garantía de encontrar agua, de una profundidad determinada ni de un caudal o volumen de extracción. La decisión de perforar y el diseño del aprovechamiento requieren evaluación y validación técnica específica.",
      { align: "justify", lineGap: 2 }
    );
    doc.moveDown(2);
    doc.text(`Elaboró: ${study.specialistName || "Especialista responsable"}`);
    if (report.status === "APPROVED") {
      doc.text(`Aprobó: ${report.approvedByName || "Responsable autorizado"}`);
      doc.text(`Fecha de aprobación: ${report.approvedAt || "No disponible"}`);
    } else {
      doc.text("Firma y aprobación: pendiente.");
    }
    doc.moveDown(2);
    doc.fontSize(8).fillColor("#6B7280").text("SOIL-MEX | Documento generado por AquaControl 360", { align: "center" });
    doc.end();
  });

  return outputPath;
}
