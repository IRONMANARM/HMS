const mongoose = require("mongoose");

const PatientSchema = new mongoose.Schema(
  {
    // Unique Hospital ID (e.g., HMS-1001)
    patientID: {
      type: String,
      unique: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    // Used for linking the Patient Portal login to this medical record
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    age: {
      type: Number,
      required: true,
    },
    gender: {
      type: String,
      enum: ["Male", "Female", "Other"],
      required: true,
    },
    contact: {
      type: String,
      required: true,
    },
    address: {
      type: String,
    },
    // The date this patient was first registered in the system
    registrationDate: {
      type: Date,
      default: Date.now,
    },
    // For quick reference on the dashboard
    lastVisit: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true },
);

// Pre-save hook to generate a random Patient ID if one isn't provided
PatientSchema.pre("save", function (next) {
  if (!this.patientID) {
    this.patientID = "HMS-" + Math.floor(1000 + Math.random() * 9000);
  }
  next();
});

module.exports = mongoose.model("Patient", PatientSchema);
