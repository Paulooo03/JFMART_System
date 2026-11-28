package com.jfmart.backend.forecast

import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Component
import org.springframework.web.server.ResponseStatusException
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Runs one of the scripts in the forecasting folder. The command is fixed: nothing a user types is
 * ever part of it (data goes through standard input). The server's passwords are removed from the
 * script's environment because it has no use for them.
 */
@Component
class PythonRunner(
    // Relative paths start at the backend folder, which is where `gradlew bootRun` runs
    @Value("\${jfmart.forecast.dir:\${FORECAST_DIR:../forecasting}}") private val folderPath: String,
    @Value("\${jfmart.forecast.python:\${FORECAST_PYTHON:}}") private val pythonPath: String
) {
    private val log = LoggerFactory.getLogger(javaClass)

    /** Returns what the script printed. */
    fun run(script: String, input: ByteArray = ByteArray(0)): ByteArray {
        val folder = File(folderPath).absoluteFile
        val python = interpreter(folder)
        val scriptFile = File(folder, script)
        if (!scriptFile.isFile || !python.isFile) {
            log.error("Forecasting is not set up: script={} python={}", scriptFile, python)
            throw unavailable("Forecasting is not set up on the server. See the README for the Python setup.")
        }

        // Files instead of pipes, so a large input or output can never stall the process
        val inFile = File.createTempFile("jfmart-forecast", ".in")
        val outFile = File.createTempFile("jfmart-forecast", ".out")
        val errorFile = File.createTempFile("jfmart-forecast", ".err")
        try {
            inFile.writeBytes(input)
            val builder = ProcessBuilder(python.path, scriptFile.path)
                .directory(folder)
                .redirectInput(inFile)
                .redirectOutput(outFile)
                .redirectError(errorFile)
            SECRET_VARIABLES.forEach { builder.environment().remove(it) }

            val process = builder.start()
            if (!process.waitFor(TIMEOUT_MINUTES, TimeUnit.MINUTES)) {
                // On Windows the venv's python.exe starts a second process, which must be stopped too
                process.descendants().forEach { it.destroyForcibly() }
                process.destroyForcibly()
                log.error("{} did not finish within {} minutes", script, TIMEOUT_MINUTES)
                throw unavailable("The forecast took too long and was stopped.")
            }
            if (process.exitValue() != 0) {
                log.error("{} failed with exit code {}: {}", script, process.exitValue(), errorFile.readText().takeLast(2000))
                throw unavailable("The forecast script failed. The server log has the details.")
            }
            return outFile.readBytes()
        } catch (e: IOException) {
            log.error("Could not run {}", script, e)
            throw unavailable("The forecast script could not be started.")
        } finally {
            listOf(inFile, outFile, errorFile).forEach { it.delete() }
        }
    }

    /** The configured Python, or the one in the forecasting folder's virtual environment. */
    private fun interpreter(folder: File): File {
        if (pythonPath.isNotBlank()) return File(pythonPath)
        val windows = System.getProperty("os.name").startsWith("Windows")
        return File(folder, if (windows) ".venv/Scripts/python.exe" else ".venv/bin/python")
    }

    private fun unavailable(message: String) = ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, message)

    private companion object {
        const val TIMEOUT_MINUTES = 3L
        val SECRET_VARIABLES = listOf("DB_PASSWORD", "JWT_SECRET", "ADMIN_PASSWORD", "COURIER_PASSWORD")
    }
}
