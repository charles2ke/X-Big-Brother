package ke.charles.xbigbrother;

import static org.junit.Assert.*;

import java.io.File;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class ReportFileTest {
    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    @Test
    public void repeatedExportsUseDistinctFilesEvenAfterDeletion() throws Exception {
        File first = TrafficMonitorPlugin.createReportFile(folder.getRoot(), "report.csv");
        assertTrue(first.delete());
        File second = TrafficMonitorPlugin.createReportFile(folder.getRoot(), "report.csv");
        assertNotEquals(first.getName(), second.getName());
        assertTrue(second.getName().endsWith(".csv"));
    }
}
